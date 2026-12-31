import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BookingChangeStatus,
  BookingStatus,
  EventStatus,
  GroupPricingMode,
  PaymentStatus,
  PaymentType,
  PromoBalanceTransactionType,
  Prisma,
  TicketStatus,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateBookingDto } from './dto/create-booking.dto';
import { BookingFilterDto } from './dto/booking-filter.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CheckInTicketDto } from './dto/check-in-ticket.dto';
import { ChangeBookingEventDto } from './dto/change-booking-event.dto';
import {
  BOOKING_EVENT_SUMMARY_SELECT,
  BOOKING_TIER_SELECT,
  ATTENDEE_SELECT,
  TICKET_SELECT,
} from './bookings.selects';

const HOLD_MINUTES = 5;
const STK_PROMPT_WINDOW_SECONDS = 60;
const EXPIRY_SWEEP_COOLDOWN_MS = 5_000;

type BookingSeatSource = {
  quantity: number;
  occupantsCount?: number | null;
};

type PaymentEventSource =
  | 'SMS'
  | 'C2B_CALLBACK'
  | 'STK_CALLBACK'
  | 'MANUAL'
  | 'SYSTEM';

type IssuedTicketItem = {
  id: string;
  ticketIndex: number;
  ticketCode: string;
  qrToken: string;
  guestName: string | null;
  guestPhone: string | null;
  status: TicketStatus;
  scannedAt: Date | null;
};

type ConfirmedBookingWithTickets = {
  id: string;
  bookingReference: string;
  attendeeId: string;
  eventId: string;
  ticketTierId: string;
  quantity: number;
  occupantsCount: number;
  totalAmountKes: number;
  amountDueKes: number;
  promoAppliedKes: number;
  status: BookingStatus;
  confirmedAt: Date | null;
  eTickets: IssuedTicketItem[];
};

@Injectable()
export class BookingsService {
  private lastGlobalSweepAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private generateReference(prefix: string): string {
    return `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
  }

  private getSeatsForBooking(booking: BookingSeatSource): number {
    return booking.occupantsCount && booking.occupantsCount > 0
      ? booking.occupantsCount
      : booking.quantity;
  }

  // ─────────────── payment event log ───────────────

  async logPaymentEvent(
    tx: Prisma.TransactionClient | PrismaService,
    input: {
      bookingId?: string;
      paymentId?: string;
      claimId?: string;
      ledgerId?: string;
      eventType: string;
      actorId?: string;
      actorRole?: string;
      source?: PaymentEventSource;
      receiptCode?: string;
      amountKes?: number;
      reason?: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    try {
      await tx.paymentEvent.create({
        data: {
          bookingId: input.bookingId ?? null,
          paymentId: input.paymentId ?? null,
          claimId: input.claimId ?? null,
          ledgerId: input.ledgerId ?? null,
          eventType: input.eventType,
          actorId: input.actorId ?? null,
          actorRole: input.actorRole ?? null,
          source: input.source ?? 'SYSTEM',
          receiptCode: input.receiptCode ?? null,
          amountKes: input.amountKes ?? null,
          reason: input.reason ?? null,
          metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
        },
      });
    } catch {
      // Never break the main flow for audit logging.
    }
  }

  // ─────────────── reservation helpers ───────────────

  private async releaseReservation(
    tx: Prisma.TransactionClient,
    ticketTierId: string,
    seats: number,
  ): Promise<void> {
    if (seats <= 0) return;
    await tx.$executeRaw`
      SELECT id FROM ticket_tiers WHERE id = ${ticketTierId}::uuid FOR UPDATE
    `;
    await tx.$executeRaw`
      UPDATE ticket_tiers
      SET quantity_reserved = GREATEST(0, quantity_reserved - ${seats}),
          version = version + 1,
          updated_at = NOW()
      WHERE id = ${ticketTierId}::uuid
    `;
  }

  private async confirmReservationToSold(
    tx: Prisma.TransactionClient,
    ticketTierId: string,
    seats: number,
    wasReserved: boolean,
  ): Promise<void> {
    if (seats <= 0) return;
    await tx.$executeRaw`
      SELECT id FROM ticket_tiers WHERE id = ${ticketTierId}::uuid FOR UPDATE
    `;
    if (wasReserved) {
      await tx.$executeRaw`
        UPDATE ticket_tiers
        SET quantity_reserved = GREATEST(0, quantity_reserved - ${seats}),
            quantity_sold = quantity_sold + ${seats},
            version = version + 1,
            updated_at = NOW()
        WHERE id = ${ticketTierId}::uuid
      `;
      return;
    }

    await tx.ticketTier.update({
      where: { id: ticketTierId },
      data: {
        quantitySold: { increment: seats },
        version: { increment: 1 },
      },
    });
  }

  // ─────────────── ticket issuance ───────────────

  private async issueTicketsForBooking(
    tx: Prisma.TransactionClient,
    booking: { id: string; quantity: number; occupantsCount?: number | null },
    existingTickets: Array<{ ticketIndex: number }> = [],
  ): Promise<IssuedTicketItem[]> {
    const targetCount = this.getSeatsForBooking(booking);
    const existingIndices = new Set(existingTickets.map((t) => t.ticketIndex));

    const missingRows: Prisma.ETicketCreateManyInput[] = [];
    for (let idx = 1; idx <= targetCount; idx += 1) {
      if (!existingIndices.has(idx)) {
        missingRows.push({
          bookingId: booking.id,
          ticketIndex: idx,
          ticketCode: this.generateReference('TKT'),
          qrToken: randomBytes(24).toString('hex'),
          status: TicketStatus.ISSUED,
        });
      }
    }

    if (missingRows.length > 0) {
      await tx.eTicket.createMany({
        data: missingRows,
        skipDuplicates: true,
      });
    }

    return tx.eTicket.findMany({
      where: { bookingId: booking.id },
      select: TICKET_SELECT,
      orderBy: { ticketIndex: 'asc' },
    });
  }

  // ─────────────── notifications ───────────────

  private async notifySafely(payload: {
    userId: string;
    type: string;
    title: string;
    message: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.notifications.create({
        userId: payload.userId,
        type: payload.type,
        title: payload.title,
        message: payload.message,
        metadata: payload.metadata ?? {},
      });
    } catch {
      // Notification failures must not roll back booking transitions.
    }
  }

  // ─────────────── expiry sweep ───────────────

  private async expireBookingsInTx(
    tx: Prisma.TransactionClient,
    bookings: Array<{
      id: string;
      ticketTierId: string;
      quantity: number;
      occupantsCount: number;
    }>,
  ): Promise<number> {
    if (bookings.length === 0) return 0;

    const expiredIds: string[] = [];
    const seatsByTier = new Map<string, number>();
    for (const booking of bookings) {
      const updated = await tx.booking.updateMany({
        where: { id: booking.id, status: BookingStatus.PENDING },
        data: {
          status: BookingStatus.EXPIRED,
          cancellationReason: `${HOLD_MINUTES}-minute reservation hold expired`,
        },
      });
      if (!updated.count) continue;
      expiredIds.push(booking.id);
      seatsByTier.set(
        booking.ticketTierId,
        (seatsByTier.get(booking.ticketTierId) ?? 0) +
          this.getSeatsForBooking(booking),
      );
    }
    if (expiredIds.length === 0) return 0;

    await this.restoreExpiredBookingChanges(tx, expiredIds);

    await Promise.all(
      Array.from(seatsByTier.entries()).map(([tierId, seats]) =>
        this.releaseReservation(tx, tierId, seats),
      ),
    );
    return expiredIds.length;
  }

  private async restoreExpiredBookingChanges(
    tx: Prisma.TransactionClient,
    bookingIds: string[],
  ): Promise<void> {
    const changes = await tx.bookingChange.findMany({
      where: {
        targetBookingId: { in: bookingIds },
        status: BookingChangeStatus.PENDING_PAYMENT,
      },
      select: {
        id: true,
        targetBookingId: true,
        promoAppliedKes: true,
        targetBooking: { select: { attendeeId: true } },
      },
    });

    for (const change of changes) {
      const updated = await tx.bookingChange.updateMany({
        where: { id: change.id, status: BookingChangeStatus.PENDING_PAYMENT },
        data: { status: BookingChangeStatus.EXPIRED },
      });
      if (!updated.count) continue;

      if (change.promoAppliedKes > 0) {
        await tx.user.update({
          where: { id: change.targetBooking.attendeeId },
          data: { promoBalanceKes: { increment: change.promoAppliedKes } },
        });
        await tx.promoBalanceTransaction.create({
          data: {
            userId: change.targetBooking.attendeeId,
            bookingId: change.targetBookingId,
            bookingChangeId: change.id,
            type: PromoBalanceTransactionType.TRANSFER_RESTORED,
            amountKes: change.promoAppliedKes,
          },
        });
      }
    }
  }

  private async expireSingleBookingIfDue(bookingId: string): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findFirst({
        where: {
          id: bookingId,
          status: BookingStatus.PENDING,
          expiresAt: { lte: now },
        },
        select: { id: true, ticketTierId: true, quantity: true, occupantsCount: true },
      });
      if (booking) await this.expireBookingsInTx(tx, [booking]);
    });
  }

  async expireStaleBookings(filter?: {
    eventId?: string;
    ticketTierId?: string;
    attendeeId?: string;
    force?: boolean;
    now?: Date;
  }): Promise<number> {
    const isScoped = Boolean(
      filter?.eventId || filter?.ticketTierId || filter?.attendeeId,
    );
    const now = filter?.now ?? new Date();
    const nowMs = now.getTime();

    if (!isScoped && !filter?.force) {
      if (nowMs - this.lastGlobalSweepAt < EXPIRY_SWEEP_COOLDOWN_MS) return 0;
      this.lastGlobalSweepAt = nowMs;
    }

    const expiredBookings = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.PENDING,
        expiresAt: { lte: now },
        ...(filter?.eventId ? { eventId: filter.eventId } : {}),
        ...(filter?.ticketTierId ? { ticketTierId: filter.ticketTierId } : {}),
        ...(filter?.attendeeId ? { attendeeId: filter.attendeeId } : {}),
      },
      select: { id: true, ticketTierId: true, quantity: true, occupantsCount: true },
    });
    if (expiredBookings.length === 0) return 0;

    return this.prisma.$transaction((tx) =>
      this.expireBookingsInTx(tx, expiredBookings),
    );
  }

  // ─────────────── promo balance ───────────────

  async getPromoBalance(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { promoBalanceKes: true },
    });
    if (!user) throw new NotFoundException('User not found');
    return { promoBalanceKes: user.promoBalanceKes };
  }

  // ─────────────── create booking ───────────────

  async createBooking(attendeeId: string, dto: CreateBookingDto) {
    await this.expireStaleBookings({
      eventId: dto.eventId,
      ticketTierId: dto.ticketTierId,
    });

    const now = new Date();
    const expiresAt = new Date(now.getTime() + HOLD_MINUTES * 60 * 1000);

    const booking = await this.prisma.$transaction(async (tx) => {
      const [account] = await tx.$queryRaw<Array<{ promo_balance_kes: number }>>`
        SELECT promo_balance_kes FROM users WHERE id = ${attendeeId}::uuid FOR UPDATE
      `;
      if (!account) throw new NotFoundException('Attendee account not found');

      const event = await tx.event.findUnique({
        where: { id: dto.eventId },
        select: {
          id: true,
          title: true,
          status: true,
          endsAt: true,
          maxAttendees: true,
          totalTicketsAvailable: true,
          allowGroupBookings: true,
        },
      });
      if (!event) throw new NotFoundException('Event not found');
      if (event.status !== EventStatus.APPROVED && event.status !== EventStatus.LIVE) {
        throw new BadRequestException(
          `Event is not open for bookings (current status: ${event.status})`,
        );
      }
      if (event.endsAt <= now) {
        throw new BadRequestException('This event has already ended');
      }

      const [lockedTier] = await tx.$queryRaw<
        Array<{
          id: string;
          event_id: string;
          name: string;
          price_kes: number;
          quantity_total: number;
          quantity_sold: number;
          quantity_reserved: number;
          is_group_subgroup: boolean;
          occupants_per_unit: number;
          pricing_mode: GroupPricingMode;
          sales_start_at: Date | null;
          sales_end_at: Date | null;
          is_active: boolean;
          version: number;
        }>
      >`
        SELECT
          id, event_id, name, price_kes, quantity_total, quantity_sold,
          quantity_reserved, is_group_subgroup, occupants_per_unit, pricing_mode,
          sales_start_at, sales_end_at, is_active, version
        FROM ticket_tiers
        WHERE id = ${dto.ticketTierId}::uuid AND event_id = ${event.id}::uuid
        FOR UPDATE
      `;
      if (!lockedTier) throw new NotFoundException('Ticket tier not found for the specified event');
      if (!lockedTier.is_active) throw new BadRequestException('This ticket tier is currently inactive');
      if (lockedTier.is_group_subgroup && !event.allowGroupBookings) {
        throw new BadRequestException('Group bookings are not enabled for this event');
      }
      if (lockedTier.sales_start_at && now < lockedTier.sales_start_at) {
        throw new BadRequestException('Ticket sales have not started yet');
      }
      if (lockedTier.sales_end_at && now > lockedTier.sales_end_at) {
        throw new BadRequestException('Ticket sales for this tier have ended');
      }

      const occupantsPerUnit = lockedTier.is_group_subgroup
        ? Math.max(1, lockedTier.occupants_per_unit)
        : 1;
      const seatsRequested = dto.quantity * occupantsPerUnit;
      const availableForTier =
        lockedTier.quantity_total - lockedTier.quantity_sold - lockedTier.quantity_reserved;
      if (seatsRequested > availableForTier) {
        throw new BadRequestException(
          `Only ${Math.max(0, availableForTier)} ticket(s) remaining in ${lockedTier.name} (${seatsRequested} required)`,
        );
      }

      const eventCaps = [event.maxAttendees, event.totalTicketsAvailable].filter(
        (cap): cap is number => cap !== null && cap !== undefined,
      );
      if (eventCaps.length > 0) {
        await tx.$executeRaw`SELECT id FROM events WHERE id = ${event.id}::uuid FOR UPDATE`;
        const totals = await tx.ticketTier.aggregate({
          where: { eventId: event.id },
          _sum: { quantitySold: true, quantityReserved: true },
        });
        const committed = (totals._sum.quantitySold ?? 0) + (totals._sum.quantityReserved ?? 0);
        if (committed + seatsRequested > Math.min(...eventCaps)) {
          throw new BadRequestException(
            'Booking exceeds the total available tickets/capacity for this event',
          );
        }
      }

      const reserved = await tx.ticketTier.updateMany({
        where: { id: lockedTier.id, version: lockedTier.version },
        data: {
          quantityReserved: { increment: seatsRequested },
          version: { increment: 1 },
        },
      });
      if (reserved.count === 0) {
        throw new ConflictException('Ticket inventory changed concurrently. Please try again.');
      }

      const unitPriceKes = lockedTier.price_kes;
      const isBundleFixed =
        lockedTier.is_group_subgroup && lockedTier.pricing_mode === GroupPricingMode.BUNDLE_FIXED;
      const totalAmountKes = isBundleFixed
        ? unitPriceKes * dto.quantity
        : unitPriceKes * seatsRequested;
      const promoAppliedKes = Math.min(account.promo_balance_kes, totalAmountKes);
      const amountDueKes = totalAmountKes - promoAppliedKes;
      const isCovered = amountDueKes === 0;

      const created = await tx.booking.create({
        data: {
          bookingReference: this.generateReference('SHC'),
          attendeeId,
          eventId: event.id,
          ticketTierId: lockedTier.id,
          quantity: dto.quantity,
          occupantsCount: seatsRequested,
          unitPriceKes,
          totalAmountKes,
          amountDueKes,
          promoAppliedKes,
          status: isCovered ? BookingStatus.CONFIRMED : BookingStatus.PENDING,
          expiresAt,
          confirmedAt: isCovered ? now : null,
        },
        select: {
          id: true,
          bookingReference: true,
          attendeeId: true,
          eventId: true,
          ticketTierId: true,
          quantity: true,
          occupantsCount: true,
          unitPriceKes: true,
          totalAmountKes: true,
          amountDueKes: true,
          promoAppliedKes: true,
          status: true,
          expiresAt: true,
          confirmedAt: true,
          createdAt: true,
          event: { select: BOOKING_EVENT_SUMMARY_SELECT },
          ticketTier: { select: BOOKING_TIER_SELECT },
          eTickets: { select: TICKET_SELECT, orderBy: { ticketIndex: 'asc' } },
        },
      });

      if (promoAppliedKes > 0) {
        await tx.user.update({
          where: { id: attendeeId },
          data: { promoBalanceKes: { decrement: promoAppliedKes } },
        });
        await tx.promoBalanceTransaction.create({
          data: {
            userId: attendeeId,
            bookingId: created.id,
            type: PromoBalanceTransactionType.BOOKING_APPLIED,
            amountKes: -promoAppliedKes,
          },
        });
      }

      await this.logPaymentEvent(tx, {
        bookingId: created.id,
        eventType: 'BOOKING_CREATED',
        actorId: attendeeId,
        source: 'SYSTEM',
        amountKes: totalAmountKes,
        metadata: {
          bookingReference: created.bookingReference,
          ticketTierId: lockedTier.id,
          quantity: dto.quantity,
          occupantsCount: seatsRequested,
          promoAppliedKes,
          amountDueKes,
          reservationHoldMinutes: HOLD_MINUTES,
          stkPromptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
        },
      });

      if (isCovered) {
        await this.confirmReservationToSold(tx, lockedTier.id, seatsRequested, true);
        const eTickets = await this.issueTicketsForBooking(tx, created, []);
        return { ...created, eTickets };
      }

      return created;
    });

    const isConfirmed = booking.status === BookingStatus.CONFIRMED;
    await this.notifySafely({
      userId: attendeeId,
      type: isConfirmed ? 'BOOKING_CONFIRMED' : 'BOOKING_CREATED',
      title: isConfirmed ? 'Ticket Confirmed' : 'Ticket Reservation Held',
      message: isConfirmed
        ? `Your booking ${booking.bookingReference} (${booking.occupantsCount} ticket(s)) for ${booking.event.title} is confirmed.`
        : `Booking ${booking.bookingReference} (${booking.occupantsCount} ticket(s) under ${booking.ticketTier.name}) is held for ${HOLD_MINUTES} minutes. Complete payment to confirm.`,
      metadata: {
        bookingId: booking.id,
        bookingReference: booking.bookingReference,
        eventId: booking.eventId,
      },
    });

    return booking;
  }

  // ─────────────── reads ───────────────

  async listMyBookings(attendeeId: string, filter?: BookingFilterDto) {
    await this.expireStaleBookings({
      attendeeId,
      ...(filter?.eventId ? { eventId: filter.eventId } : {}),
    });

    const now = new Date();
    const rows = await this.prisma.booking.findMany({
      where: {
        attendeeId,
        ...(filter?.status ? { status: filter.status } : {}),
        ...(filter?.eventId ? { eventId: filter.eventId } : {}),
      },
      select: {
        id: true,
        bookingReference: true,
        attendeeId: true,
        eventId: true,
        ticketTierId: true,
        quantity: true,
        occupantsCount: true,
        unitPriceKes: true,
        totalAmountKes: true,
        amountDueKes: true,
        promoAppliedKes: true,
        status: true,
        claimedReceiptCode: true,
        verificationNote: true,
        expiresAt: true,
        confirmedAt: true,
        cancelledAt: true,
        cancellationReason: true,
        createdAt: true,
        sourceChanges: {
          where: { status: BookingChangeStatus.PENDING_PAYMENT },
          select: { id: true },
        },
        event: { select: { ...BOOKING_EVENT_SUMMARY_SELECT, address: true } },
        ticketTier: { select: BOOKING_TIER_SELECT },
        payments: {
          select: {
            id: true,
            status: true,
            amountKes: true,
            mpesaReceipt: true,
            billReference: true,
            failureReason: true,
            method: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        eTickets: { select: TICKET_SELECT, orderBy: { ticketIndex: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((b) => ({
      ...b,
      canRetryPayment:
        b.status === BookingStatus.PENDING &&
        b.amountDueKes > 0 &&
        b.expiresAt > now,
      stkPromptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
    }));
  }

  async getBookingById(bookingId: string, userId: string, userRole?: string) {
    await this.expireSingleBookingIfDue(bookingId);

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        bookingReference: true,
        attendeeId: true,
        eventId: true,
        ticketTierId: true,
        quantity: true,
        occupantsCount: true,
        unitPriceKes: true,
        totalAmountKes: true,
        amountDueKes: true,
        promoAppliedKes: true,
        status: true,
        claimedReceiptCode: true,
        verificationNote: true,
        expiresAt: true,
        confirmedAt: true,
        cancelledAt: true,
        cancellationReason: true,
        createdAt: true,
        sourceChanges: {
          where: { status: BookingChangeStatus.PENDING_PAYMENT },
          select: { id: true },
        },
        attendee: { select: ATTENDEE_SELECT },
        event: {
          select: {
            ...BOOKING_EVENT_SUMMARY_SELECT,
            address: true,
            organizer: {
              select: {
                id: true,
                userId: true,
                businessName: true,
                paymentMethods: {
                  where: { isActive: true },
                  orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
                  select: {
                    id: true,
                    methodType: true,
                    shortcode: true,
                    accountNumber: true,
                    phoneNumber: true,
                    displayLabel: true,
                    isDefault: true,
                  },
                },
              },
            },
          },
        },
        ticketTier: { select: BOOKING_TIER_SELECT },
        payments: {
          select: {
            id: true,
            status: true,
            amountKes: true,
            mpesaReceipt: true,
            billReference: true,
            checkoutRequestId: true,
            failureReason: true,
            method: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        eTickets: { select: TICKET_SELECT, orderBy: { ticketIndex: 'asc' } },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const canAccess =
      booking.attendeeId === userId ||
      booking.event.organizer?.userId === userId ||
      userRole === 'ADMIN';
    if (!canAccess) throw new ForbiddenException('You do not have access to this booking');

    const now = new Date();
    return {
      ...booking,
      canRetryPayment:
        booking.status === BookingStatus.PENDING &&
        booking.amountDueKes > 0 &&
        booking.expiresAt > now,
      stkPromptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
    };
  }

  async getBookingPaymentInfo(
    bookingId: string,
    userId: string,
    userRole?: string,
  ) {
    const booking = await this.getBookingById(bookingId, userId, userRole);
    return {
      paymentMode: 'CENTRAL' as const,
      phonePromptRequired: true,
      reservationExpiresAt: booking.expiresAt,
      canRetryPayment: booking.canRetryPayment,
      stkPromptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
    };
  }

  async getBookingPaymentEvents(
    bookingId: string,
    userId: string,
    userRole?: string,
  ) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        attendeeId: true,
        event: { select: { organizer: { select: { userId: true } } } },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const canAccess =
      booking.attendeeId === userId ||
      booking.event.organizer?.userId === userId ||
      userRole === 'ADMIN';
    if (!canAccess) throw new ForbiddenException('You do not have access to this booking');

    return this.prisma.paymentEvent.findMany({
      where: { bookingId },
      orderBy: { createdAt: 'asc' },
      include: {
        claim: { select: { id: true, status: true, mismatchReason: true } },
        ledger: { select: { id: true, receiptCode: true, status: true } },
      },
    });
  }

  // ─────────────── cancel (no cash refund; credit to system balance) ───────────────

  async cancelBooking(bookingId: string, userId: string, dto?: CancelBookingDto) {
    await this.expireSingleBookingIfDue(bookingId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          attendeeId: true,
          ticketTierId: true,
          quantity: true,
          occupantsCount: true,
          totalAmountKes: true,
          promoAppliedKes: true,
          status: true,
          eTickets: { select: { id: true, status: true } },
          payments: {
            where: {
              paymentType: PaymentType.TICKET_PAYMENT,
              status: PaymentStatus.SUCCESS,
            },
            select: { amountKes: true },
          },
          claimedLedgerRow: { select: { amountKes: true } },
          sourceChanges: {
            where: { status: BookingChangeStatus.PENDING_PAYMENT },
            select: { id: true },
          },
        },
      });
      if (!booking) throw new NotFoundException('Booking not found');
      if (booking.attendeeId !== userId) {
        throw new ForbiddenException('You can only cancel your own bookings');
      }

      const cancellableStatuses: BookingStatus[] = [
        BookingStatus.PENDING,
        BookingStatus.PAYMENT_RECEIVED,
        BookingStatus.CONFIRMED,
      ];
      if (!cancellableStatuses.includes(booking.status)) {
        throw new BadRequestException(`Cannot cancel a booking with status ${booking.status}`);
      }

      if (booking.status === BookingStatus.CONFIRMED) {
        if (booking.sourceChanges.length > 0) {
          throw new ConflictException(
            'Cannot cancel while an event change is pending payment.',
          );
        }
        if (booking.eTickets.some((t) => t.status === TicketStatus.SCANNED)) {
          throw new BadRequestException(
            'Cannot cancel a booking after a ticket has already been scanned/checked in.',
          );
        }
      }

      const seats = this.getSeatsForBooking(booking);
      const paidKes =
        booking.status === BookingStatus.CONFIRMED
          ? Math.max(
              booking.payments.reduce((sum, p) => sum + p.amountKes, 0),
              booking.claimedLedgerRow?.amountKes ?? 0,
            ) + booking.promoAppliedKes
          : booking.promoAppliedKes;

      const transitioned = await tx.booking.updateMany({
        where: { id: booking.id, status: { in: cancellableStatuses } },
        data: {
          status: BookingStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason:
            dto?.reason ||
            (booking.status === BookingStatus.CONFIRMED
              ? 'Cancelled by attendee; value credited to system balance (no cash refund)'
              : 'Cancelled by attendee'),
        },
      });
      if (transitioned.count === 0) {
        throw new ConflictException('Booking status changed concurrently. Please retry.');
      }

      if (booking.status === BookingStatus.PENDING) {
        await this.releaseReservation(tx, booking.ticketTierId, seats);
      } else if (booking.status === BookingStatus.CONFIRMED) {
        await tx.eTicket.updateMany({
          where: { bookingId: booking.id, status: TicketStatus.ISSUED },
          data: { status: TicketStatus.REVOKED },
        });
        await tx.$executeRaw`
          SELECT id FROM ticket_tiers
          WHERE id = ${booking.ticketTierId}::uuid FOR UPDATE
        `;
        await tx.$executeRaw`
          UPDATE ticket_tiers
          SET quantity_sold = GREATEST(0, quantity_sold - ${seats}),
              version = version + 1,
              updated_at = NOW()
          WHERE id = ${booking.ticketTierId}::uuid
        `;
      }

      if (paidKes > 0) {
        await tx.user.update({
          where: { id: userId },
          data: { promoBalanceKes: { increment: paidKes } },
        });
        await tx.promoBalanceTransaction.create({
          data: {
            userId,
            bookingId: booking.id,
            type: PromoBalanceTransactionType.TRANSFER_CREDIT,
            amountKes: paidKes,
          },
        });
      }

      await this.logPaymentEvent(tx, {
        bookingId: booking.id,
        eventType: 'BOOKING_CANCELLED',
        actorId: userId,
        source: 'SYSTEM',
        amountKes: paidKes,
        reason: dto?.reason || 'Cancelled by attendee',
        metadata: {
          previousStatus: booking.status,
          creditedToSystemBalanceKes: paidKes,
          cashRefundIssued: false,
        },
      });

      const saved = await tx.booking.findUnique({
        where: { id: booking.id },
        select: {
          id: true,
          bookingReference: true,
          status: true,
          cancelledAt: true,
          event: { select: { id: true, title: true } },
          ticketTier: { select: { id: true, name: true } },
        },
      });

      return saved
        ? {
            ...saved,
            creditedBalanceKes: paidKes,
            refundPolicy: 'NO_CASH_REFUND_BALANCE_CREDIT' as const,
          }
        : null;
    });

    if (!updated) throw new NotFoundException('Booking not found after cancellation');

    await this.notifySafely({
      userId,
      type: 'BOOKING_CANCELLED',
      title: 'Booking Cancelled',
      message:
        updated.creditedBalanceKes > 0
          ? `Booking ${updated.bookingReference} for ${updated.event.title} was cancelled. KES ${updated.creditedBalanceKes} has been added to your account balance for future events (no cash refund).`
          : `Booking ${updated.bookingReference} for ${updated.event.title} has been cancelled.`,
      metadata: {
        bookingId: updated.id,
        bookingReference: updated.bookingReference,
        creditedBalanceKes: updated.creditedBalanceKes,
      },
    });
    return updated;
  }

  // ─────────────── event change (higher -> pay difference; lower -> credit balance) ───────────────

  private async calculateBookingChangeQuote(
    tx: Prisma.TransactionClient | PrismaService,
    userId: string,
    bookingId: string,
    dto: ChangeBookingEventDto,
  ) {
    const sourceBooking = await tx.booking.findFirst({
      where: { id: bookingId, attendeeId: userId },
      select: {
        id: true,
        attendeeId: true,
        eventId: true,
        ticketTierId: true,
        bookingReference: true,
        quantity: true,
        occupantsCount: true,
        totalAmountKes: true,
        amountDueKes: true,
        promoAppliedKes: true,
        status: true,
        event: { select: { title: true, endsAt: true } },
        eTickets: { select: { status: true } },
        payments: {
          where: {
            paymentType: PaymentType.TICKET_PAYMENT,
            status: PaymentStatus.SUCCESS,
          },
          select: { amountKes: true },
        },
        claimedLedgerRow: { select: { amountKes: true } },
        sourceChanges: {
          where: { status: BookingChangeStatus.PENDING_PAYMENT },
          select: { id: true },
        },
      },
    });
    if (!sourceBooking) throw new NotFoundException('Booking not found');
    if (sourceBooking.status !== BookingStatus.CONFIRMED) {
      throw new BadRequestException('Only confirmed bookings can be changed to another event.');
    }
    if (sourceBooking.event.endsAt <= new Date()) {
      throw new BadRequestException('A booking cannot be changed after its event has ended.');
    }
    if (sourceBooking.sourceChanges.length > 0 || sourceBooking.eventId === dto.eventId) {
      throw new BadRequestException(
        sourceBooking.sourceChanges.length > 0
          ? 'A change for this booking is already being processed.'
          : 'Choose a different event.',
      );
    }

    const occupantsCount = this.getSeatsForBooking(sourceBooking);
    if (
      sourceBooking.eTickets.length !== occupantsCount ||
      sourceBooking.eTickets.some((t) => t.status !== TicketStatus.ISSUED)
    ) {
      throw new BadRequestException('Only bookings with unscanned, active tickets can be changed.');
    }

    const successfulPaymentKes = sourceBooking.payments.reduce(
      (total, p) => total + p.amountKes,
      0,
    );
    const sourceValueKes =
      Math.max(successfulPaymentKes, sourceBooking.claimedLedgerRow?.amountKes ?? 0) +
      sourceBooking.promoAppliedKes;
    if (sourceValueKes < sourceBooking.totalAmountKes) {
      throw new BadRequestException(
        'This booking does not have a verified full payment and cannot be changed.',
      );
    }

    const targetEvent = await tx.event.findUnique({
      where: { id: dto.eventId },
      select: {
        id: true,
        title: true,
        status: true,
        startsAt: true,
        endsAt: true,
        maxAttendees: true,
        totalTicketsAvailable: true,
        allowGroupBookings: true,
      },
    });
    if (!targetEvent) throw new NotFoundException('Destination event not found');
    if (targetEvent.status !== EventStatus.APPROVED && targetEvent.status !== EventStatus.LIVE) {
      throw new BadRequestException('The destination event is not open for bookings.');
    }
    const now = new Date();
    if (targetEvent.startsAt <= now || targetEvent.endsAt <= now) {
      throw new BadRequestException('The destination event has already started or ended.');
    }

    const targetTier = await tx.ticketTier.findFirst({
      where: { id: dto.ticketTierId, eventId: targetEvent.id },
      select: {
        id: true,
        name: true,
        priceKes: true,
        quantityTotal: true,
        quantitySold: true,
        quantityReserved: true,
        isGroupSubgroup: true,
        occupantsPerUnit: true,
        pricingMode: true,
        salesStartAt: true,
        salesEndAt: true,
        isActive: true,
      },
    });
    if (!targetTier) throw new NotFoundException('Ticket tier not found for the destination event.');
    if (!targetTier.isActive) throw new BadRequestException('The selected ticket tier is inactive.');
    if (targetTier.isGroupSubgroup && !targetEvent.allowGroupBookings) {
      throw new BadRequestException('Group bookings are not enabled for the destination event.');
    }
    if (targetTier.salesStartAt && now < targetTier.salesStartAt) {
      throw new BadRequestException('Ticket sales have not started yet.');
    }
    if (targetTier.salesEndAt && now > targetTier.salesEndAt) {
      throw new BadRequestException('Ticket sales for this tier have ended.');
    }

    const occupantsPerUnit = targetTier.isGroupSubgroup
      ? Math.max(1, targetTier.occupantsPerUnit)
      : 1;
    if (occupantsCount % occupantsPerUnit !== 0) {
      throw new BadRequestException(
        `Choose a ticket tier that can accommodate all ${occupantsCount} attendees.`,
      );
    }
    const quantity = occupantsCount / occupantsPerUnit;
    const targetValueKes =
      targetTier.isGroupSubgroup && targetTier.pricingMode === GroupPricingMode.BUNDLE_FIXED
        ? targetTier.priceKes * quantity
        : targetTier.priceKes * occupantsCount;

    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { promoBalanceKes: true },
    });
    if (!user) throw new NotFoundException('User not found');

    const differenceKes = targetValueKes - sourceValueKes;
    const promoAppliedKes = Math.min(Math.max(differenceKes, 0), user.promoBalanceKes);

    return {
      sourceBooking,
      targetEvent,
      targetTier,
      occupantsCount,
      quantity,
      sourceValueKes,
      targetValueKes,
      promoBalanceKes: user.promoBalanceKes,
      promoAppliedKes,
      amountDueKes: Math.max(differenceKes - promoAppliedKes, 0),
      promoCreditKes: Math.max(-differenceKes, 0),
    };
  }

  async previewBookingChange(
    userId: string,
    bookingId: string,
    dto: ChangeBookingEventDto,
  ) {
    const quote = await this.calculateBookingChangeQuote(this.prisma, userId, bookingId, dto);
    return {
      sourceEventTitle: quote.sourceBooking.event.title,
      destinationEventTitle: quote.targetEvent.title,
      occupantsCount: quote.occupantsCount,
      quantity: quote.quantity,
      sourceValueKes: quote.sourceValueKes,
      targetValueKes: quote.targetValueKes,
      promoBalanceKes: quote.promoBalanceKes,
      promoAppliedKes: quote.promoAppliedKes,
      amountDueKes: quote.amountDueKes,
      promoCreditKes: quote.promoCreditKes,
      stkPromptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
    };
  }

  async changeBookingEvent(
    userId: string,
    bookingId: string,
    dto: ChangeBookingEventDto,
  ) {
    try {
      const outcome = await this.prisma.$transaction(async (tx) => {
        const [account] = await tx.$queryRaw<Array<{ promo_balance_kes: number }>>`
          SELECT promo_balance_kes FROM users WHERE id = ${userId}::uuid FOR UPDATE
        `;
        if (!account) throw new NotFoundException('User not found');

        const quote = await this.calculateBookingChangeQuote(tx, userId, bookingId, dto);
        if (quote.promoAppliedKes > account.promo_balance_kes) {
          throw new ConflictException('Promo balance changed. Refresh the quote and try again.');
        }

        const [lockedTier] = await tx.$queryRaw<
          Array<{
            id: string;
            quantity_total: number;
            quantity_sold: number;
            quantity_reserved: number;
            version: number;
          }>
        >`
          SELECT id, quantity_total, quantity_sold, quantity_reserved, version
          FROM ticket_tiers
          WHERE id = ${quote.targetTier.id}::uuid
            AND event_id = ${quote.targetEvent.id}::uuid
          FOR UPDATE
        `;
        if (!lockedTier) {
          throw new NotFoundException('Ticket tier not found for the destination event.');
        }
        const availableForTier =
          lockedTier.quantity_total - lockedTier.quantity_sold - lockedTier.quantity_reserved;
        if (quote.occupantsCount > availableForTier) {
          throw new BadRequestException(
            `Only ${Math.max(0, availableForTier)} ticket(s) remain in ${quote.targetTier.name}.`,
          );
        }

        const eventCaps = [
          quote.targetEvent.maxAttendees,
          quote.targetEvent.totalTicketsAvailable,
        ].filter((cap): cap is number => cap !== null && cap !== undefined);
        if (eventCaps.length > 0) {
          await tx.$executeRaw`SELECT id FROM events WHERE id = ${quote.targetEvent.id}::uuid FOR UPDATE`;
          const totals = await tx.ticketTier.aggregate({
            where: { eventId: quote.targetEvent.id },
            _sum: { quantitySold: true, quantityReserved: true },
          });
          const committed = (totals._sum.quantitySold ?? 0) + (totals._sum.quantityReserved ?? 0);
          if (committed + quote.occupantsCount > Math.min(...eventCaps)) {
            throw new BadRequestException(
              'The destination event does not have capacity for all attendees.',
            );
          }
        }

        const reserved = await tx.ticketTier.updateMany({
          where: { id: lockedTier.id, version: lockedTier.version },
          data: {
            quantityReserved: { increment: quote.occupantsCount },
            version: { increment: 1 },
          },
        });
        if (!reserved.count) {
          throw new ConflictException('Ticket inventory changed concurrently. Please try again.');
        }

        const now = new Date();
        const expiresAt = new Date(now.getTime() + HOLD_MINUTES * 60 * 1000);
        const targetBooking = await tx.booking.create({
          data: {
            bookingReference: this.generateReference('SHC'),
            attendeeId: userId,
            eventId: quote.targetEvent.id,
            ticketTierId: quote.targetTier.id,
            quantity: quote.quantity,
            occupantsCount: quote.occupantsCount,
            unitPriceKes: quote.targetTier.priceKes,
            totalAmountKes: quote.targetValueKes,
            amountDueKes: quote.amountDueKes,
            promoAppliedKes: quote.promoAppliedKes,
            status: BookingStatus.PENDING,
            expiresAt,
          },
          select: {
            id: true,
            bookingReference: true,
            attendeeId: true,
            eventId: true,
            ticketTierId: true,
            quantity: true,
            occupantsCount: true,
            unitPriceKes: true,
            totalAmountKes: true,
            amountDueKes: true,
            promoAppliedKes: true,
            status: true,
            expiresAt: true,
          },
        });

        const change = await tx.bookingChange.create({
          data: {
            sourceBookingId: quote.sourceBooking.id,
            targetBookingId: targetBooking.id,
            sourceValueKes: quote.sourceValueKes,
            targetValueKes: quote.targetValueKes,
            promoAppliedKes: quote.promoAppliedKes,
            additionalDueKes: quote.amountDueKes,
            promoCreditKes: quote.promoCreditKes,
            expiresAt,
          },
        });

        if (quote.promoAppliedKes > 0) {
          await tx.user.update({
            where: { id: userId },
            data: { promoBalanceKes: { decrement: quote.promoAppliedKes } },
          });
          await tx.promoBalanceTransaction.create({
            data: {
              userId,
              bookingId: targetBooking.id,
              bookingChangeId: change.id,
              type: PromoBalanceTransactionType.TRANSFER_APPLIED,
              amountKes: -quote.promoAppliedKes,
            },
          });
        }

        await this.logPaymentEvent(tx, {
          bookingId: quote.sourceBooking.id,
          eventType: 'BOOKING_EVENT_CHANGE_STARTED',
          actorId: userId,
          source: 'SYSTEM',
          amountKes: quote.amountDueKes,
          metadata: {
            changeId: change.id,
            targetBookingId: targetBooking.id,
            targetEventId: quote.targetEvent.id,
            targetValueKes: quote.targetValueKes,
            promoAppliedKes: quote.promoAppliedKes,
            promoCreditKes: quote.promoCreditKes,
          },
        });

        const completedBooking =
          quote.amountDueKes === 0
            ? await this.completeBookingChangeInTx(change.id, tx)
            : null;

        return {
          changeId: change.id,
          status:
            quote.amountDueKes === 0
              ? BookingChangeStatus.COMPLETED
              : BookingChangeStatus.PENDING_PAYMENT,
          amountDueKes: quote.amountDueKes,
          promoCreditKes: quote.promoCreditKes,
          stkPromptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
          booking: completedBooking ?? targetBooking,
        };
      });

      if (outcome.status === BookingChangeStatus.COMPLETED) {
        const confirmed = outcome.booking as ConfirmedBookingWithTickets;
        await this.notifySafely({
          userId,
          type: 'BOOKING_CONFIRMED',
          title: 'Event Change Confirmed',
          message:
            outcome.promoCreditKes > 0
              ? `Your booking ${confirmed.bookingReference} is confirmed and KES ${outcome.promoCreditKes} has been credited to your account balance.`
              : `Your booking ${confirmed.bookingReference} is confirmed and your e-tickets are ready.`,
          metadata: {
            bookingId: confirmed.id,
            bookingReference: confirmed.bookingReference,
            eventId: confirmed.eventId,
            promoCreditKes: outcome.promoCreditKes,
          },
        });
      }

      return outcome;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A change for this booking is already being processed.');
      }
      throw error;
    }
  }

  private async completeBookingChangeInTx(
    changeId: string,
    tx: Prisma.TransactionClient,
  ): Promise<ConfirmedBookingWithTickets> {
    const change = await tx.bookingChange.findUnique({
      where: { id: changeId },
      select: {
        id: true,
        status: true,
        sourceValueKes: true,
        targetValueKes: true,
        promoAppliedKes: true,
        promoCreditKes: true,
        sourceBooking: {
          select: {
            id: true,
            attendeeId: true,
            bookingReference: true,
            ticketTierId: true,
            quantity: true,
            occupantsCount: true,
            status: true,
            eTickets: { select: { id: true, status: true } },
          },
        },
        targetBooking: {
          select: {
            id: true,
            bookingReference: true,
            attendeeId: true,
            eventId: true,
          },
        },
      },
    });
    if (!change || change.status !== BookingChangeStatus.PENDING_PAYMENT) {
      throw new ConflictException('This event change is no longer active.');
    }
    if (change.sourceBooking.status !== BookingStatus.CONFIRMED) {
      throw new ConflictException('The original booking is no longer confirmed.');
    }
    if (change.sourceBooking.eTickets.some((t) => t.status !== TicketStatus.ISSUED)) {
      throw new ConflictException('The original tickets are no longer eligible for transfer.');
    }

    const changed = await tx.bookingChange.updateMany({
      where: { id: change.id, status: BookingChangeStatus.PENDING_PAYMENT },
      data: { status: BookingChangeStatus.COMPLETED, completedAt: new Date() },
    });
    if (!changed.count) {
      throw new ConflictException('This event change was already processed.');
    }

    const sourceCancelled = await tx.booking.updateMany({
      where: { id: change.sourceBooking.id, status: BookingStatus.CONFIRMED },
      data: {
        status: BookingStatus.CANCELLED,
        cancelledAt: new Date(),
        cancellationReason: `Changed to another event under booking ${change.targetBooking.bookingReference}`,
      },
    });
    if (!sourceCancelled.count) {
      throw new ConflictException('The original booking is no longer eligible for transfer.');
    }

    const ticketRevocation = await tx.eTicket.updateMany({
      where: { bookingId: change.sourceBooking.id, status: TicketStatus.ISSUED },
      data: { status: TicketStatus.REVOKED },
    });
    if (ticketRevocation.count !== change.sourceBooking.eTickets.length) {
      throw new ConflictException(
        'The original tickets changed while the event change was being completed.',
      );
    }

    const sourceSeats = this.getSeatsForBooking(change.sourceBooking);
    await tx.$executeRaw`
      SELECT id FROM ticket_tiers
      WHERE id = ${change.sourceBooking.ticketTierId}::uuid FOR UPDATE
    `;
    await tx.$executeRaw`
      UPDATE ticket_tiers
      SET quantity_sold = GREATEST(0, quantity_sold - ${sourceSeats}),
          version = version + 1,
          updated_at = NOW()
      WHERE id = ${change.sourceBooking.ticketTierId}::uuid
    `;

    const booking = await this.confirmBookingPaymentInTx(change.targetBooking.id, tx, true);
    if (change.promoCreditKes > 0) {
      await tx.user.update({
        where: { id: change.targetBooking.attendeeId },
        data: { promoBalanceKes: { increment: change.promoCreditKes } },
      });
      await tx.promoBalanceTransaction.create({
        data: {
          userId: change.targetBooking.attendeeId,
          bookingId: change.targetBooking.id,
          bookingChangeId: change.id,
          type: PromoBalanceTransactionType.TRANSFER_CREDIT,
          amountKes: change.promoCreditKes,
        },
      });
    }

    await this.logPaymentEvent(tx, {
      bookingId: change.sourceBooking.id,
      eventType: 'BOOKING_EVENT_CHANGE_COMPLETED',
      actorId: change.targetBooking.attendeeId,
      source: 'SYSTEM',
      amountKes: change.targetValueKes,
      metadata: {
        changeId: change.id,
        targetBookingId: change.targetBooking.id,
        sourceValueKes: change.sourceValueKes,
        promoCreditKes: change.promoCreditKes,
      },
    });
    return booking;
  }

  // Keep reservation active until its 5-minute expiresAt unless actually expired;
  // failed STK prompts simply let the user retry while expiresAt > now.
  async failPendingBookingChange(
    bookingId: string,
    tx: Prisma.TransactionClient,
    reason: string,
  ): Promise<void> {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, status: true, expiresAt: true },
    });
    if (!booking || booking.status !== BookingStatus.PENDING) return;

    if (booking.expiresAt > new Date()) {
      await this.logPaymentEvent(tx, {
        bookingId,
        eventType: 'STK_PROMPT_ATTEMPT_FAILED_RETRY_AVAILABLE',
        source: 'STK_CALLBACK',
        reason,
        metadata: { reservationExpiresAt: booking.expiresAt.toISOString() },
      });
      return;
    }

    const change = await tx.bookingChange.findUnique({
      where: { targetBookingId: bookingId },
      select: {
        id: true,
        promoAppliedKes: true,
        targetBooking: {
          select: {
            id: true,
            attendeeId: true,
            ticketTierId: true,
            quantity: true,
            occupantsCount: true,
          },
        },
      },
    });
    if (!change) return;

    const updated = await tx.bookingChange.updateMany({
      where: { id: change.id, status: BookingChangeStatus.PENDING_PAYMENT },
      data: { status: BookingChangeStatus.EXPIRED },
    });
    if (!updated.count) return;

    const expiredBooking = await tx.booking.updateMany({
      where: { id: bookingId, status: BookingStatus.PENDING },
      data: { status: BookingStatus.EXPIRED, cancellationReason: reason },
    });

    if (change.promoAppliedKes > 0) {
      await tx.user.update({
        where: { id: change.targetBooking.attendeeId },
        data: { promoBalanceKes: { increment: change.promoAppliedKes } },
      });
      await tx.promoBalanceTransaction.create({
        data: {
          userId: change.targetBooking.attendeeId,
          bookingId,
          bookingChangeId: change.id,
          type: PromoBalanceTransactionType.TRANSFER_RESTORED,
          amountKes: change.promoAppliedKes,
        },
      });
    }

    if (expiredBooking.count) {
      await this.releaseReservation(
        tx,
        change.targetBooking.ticketTierId,
        this.getSeatsForBooking(change.targetBooking),
      );
    }
  }

  async creditLateBookingChangePayment(
    bookingId: string,
    amountKes: number,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const change = await tx.bookingChange.findUnique({
      where: { targetBookingId: bookingId },
      select: {
        id: true,
        status: true,
        targetBooking: { select: { attendeeId: true } },
      },
    });
    if (
      !change ||
      (change.status !== BookingChangeStatus.EXPIRED && change.status !== BookingChangeStatus.FAILED)
    ) {
      return false;
    }
    if (amountKes <= 0) {
      throw new BadRequestException('Late event-change payment amount is invalid.');
    }

    await tx.user.update({
      where: { id: change.targetBooking.attendeeId },
      data: { promoBalanceKes: { increment: amountKes } },
    });
    await tx.promoBalanceTransaction.create({
      data: {
        userId: change.targetBooking.attendeeId,
        bookingId,
        bookingChangeId: change.id,
        type: PromoBalanceTransactionType.TRANSFER_CREDIT,
        amountKes,
      },
    });
    await this.logPaymentEvent(tx, {
      bookingId,
      eventType: 'LATE_EVENT_CHANGE_PAYMENT_CREDITED',
      source: 'STK_CALLBACK',
      amountKes,
      metadata: { changeId: change.id },
    });
    return true;
  }

  // ─────────────── organizer listings ───────────────

  async listEventBookingsForOrganizer(
    eventId: string,
    userId: string,
    userRole?: string,
    filter?: BookingFilterDto & { q?: string },
  ) {
    const [event] = await Promise.all([
      this.prisma.event.findUnique({
        where: { id: eventId },
        select: {
          id: true,
          title: true,
          organizer: { select: { id: true, userId: true, businessName: true } },
        },
      }),
      this.expireStaleBookings({ eventId }),
    ]);
    if (!event) throw new NotFoundException('Event not found');
    if (event.organizer?.userId !== userId && userRole !== 'ADMIN') {
      throw new ForbiddenException('You do not own this event');
    }

    const search = filter?.q?.trim();
    const items = await this.prisma.booking.findMany({
      where: {
        eventId,
        ...(filter?.status ? { status: filter.status } : {}),
        ...(search
          ? {
              OR: [
                { bookingReference: { contains: search, mode: 'insensitive' } },
                { claimedReceiptCode: { contains: search, mode: 'insensitive' } },
                {
                  attendee: {
                    is: {
                      OR: [
                        { fullName: { contains: search, mode: 'insensitive' } },
                        { email: { contains: search, mode: 'insensitive' } },
                        { phone: { contains: search, mode: 'insensitive' } },
                      ],
                    },
                  },
                },
                {
                  eTickets: {
                    some: {
                      OR: [
                        { ticketCode: { contains: search, mode: 'insensitive' } },
                        { guestName: { contains: search, mode: 'insensitive' } },
                      ],
                    },
                  },
                },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        bookingReference: true,
        quantity: true,
        occupantsCount: true,
        unitPriceKes: true,
        totalAmountKes: true,
        status: true,
        claimedReceiptCode: true,
        verificationNote: true,
        expiresAt: true,
        confirmedAt: true,
        createdAt: true,
        attendee: { select: ATTENDEE_SELECT },
        ticketTier: { select: BOOKING_TIER_SELECT },
        eTickets: {
          select: {
            id: true,
            ticketIndex: true,
            ticketCode: true,
            guestName: true,
            guestPhone: true,
            status: true,
            scannedAt: true,
          },
          orderBy: { ticketIndex: 'asc' },
        },
        payments: {
          select: {
            id: true,
            status: true,
            amountKes: true,
            mpesaReceipt: true,
            method: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const summary = items.reduce(
      (acc, b) => {
        const seats = this.getSeatsForBooking(b);
        acc.totalBookings += 1;
        acc.totalOccupants += seats;
        if (b.status === BookingStatus.CONFIRMED) {
          acc.confirmedBookings += 1;
          acc.confirmedOccupants += seats;
          acc.grossRevenueKes += b.totalAmountKes;
        } else if (
          b.status === BookingStatus.PENDING ||
          b.status === BookingStatus.PAYMENT_RECEIVED
        ) {
          acc.pendingBookings += 1;
          acc.pendingOccupants += seats;
        }
        acc.checkedInTickets += b.eTickets.filter((t) => t.status === TicketStatus.SCANNED).length;
        return acc;
      },
      {
        totalBookings: 0,
        totalOccupants: 0,
        confirmedBookings: 0,
        confirmedOccupants: 0,
        pendingBookings: 0,
        pendingOccupants: 0,
        checkedInTickets: 0,
        grossRevenueKes: 0,
      },
    );

    return { eventId: event.id, eventTitle: event.title, summary, items };
  }

  // ─────────────── check-in ───────────────

  async checkInTicket(userId: string, userRole: string | undefined, dto: CheckInTicketDto) {
    const code = dto.ticketCode?.trim();
    const token = dto.qrToken?.trim();
    if (!code && !token) {
      throw new BadRequestException('Provide either ticketCode or qrToken to check in a ticket');
    }

    const ticket = await this.prisma.eTicket.findFirst({
      where: code ? { ticketCode: { equals: code, mode: 'insensitive' } } : { qrToken: token },
      select: {
        id: true,
        ticketIndex: true,
        ticketCode: true,
        guestName: true,
        guestPhone: true,
        status: true,
        scannedAt: true,
        booking: {
          select: {
            id: true,
            eventId: true,
            bookingReference: true,
            occupantsCount: true,
            status: true,
            sourceChanges: {
              where: { status: BookingChangeStatus.PENDING_PAYMENT },
              select: { id: true },
            },
            attendee: { select: { id: true, fullName: true, phone: true } },
            ticketTier: {
              select: {
                id: true,
                name: true,
                isGroupSubgroup: true,
                groupCategory: true,
                occupantsPerUnit: true,
              },
            },
            event: { select: { id: true, title: true, organizer: { select: { userId: true } } } },
          },
        },
      },
    });
    if (!ticket) throw new NotFoundException('E-ticket not found');
    if (dto.eventId && ticket.booking.eventId !== dto.eventId) {
      throw new BadRequestException('This e-ticket belongs to a different event');
    }
    if (ticket.booking.event.organizer?.userId !== userId && userRole !== 'ADMIN') {
      throw new ForbiddenException('You are not authorized to check in tickets for this event');
    }
    if (ticket.booking.status !== BookingStatus.CONFIRMED) {
      throw new BadRequestException(
        `Cannot check in ticket because booking is ${ticket.booking.status}`,
      );
    }
    if (ticket.booking.sourceChanges.length > 0) {
      throw new ConflictException(
        'This ticket is temporarily unavailable while its event change is being processed.',
      );
    }
    if (ticket.status === TicketStatus.SCANNED) {
      return { alreadyCheckedIn: true, ticket };
    }

    const updatedTicket = await this.prisma.eTicket.update({
      where: { id: ticket.id },
      data: { status: TicketStatus.SCANNED, scannedAt: new Date() },
      select: {
        id: true,
        ticketIndex: true,
        ticketCode: true,
        guestName: true,
        guestPhone: true,
        status: true,
        scannedAt: true,
        booking: {
          select: {
            id: true,
            bookingReference: true,
            occupantsCount: true,
            attendee: { select: { id: true, fullName: true, phone: true } },
            ticketTier: { select: { id: true, name: true, groupCategory: true } },
          },
        },
      },
    });

    await this.logPaymentEvent(this.prisma, {
      bookingId: ticket.booking.id,
      eventType: 'TICKET_CHECKED_IN',
      actorId: userId,
      actorRole: userRole,
      source: 'SYSTEM',
      metadata: { ticketId: ticket.id, ticketCode: ticket.ticketCode },
    });

    return { alreadyCheckedIn: false, ticket: updatedTicket };
  }

  // ─────────────── confirmation (called from STK callback + C2B) ───────────────

  private async confirmBookingPaymentInTx(
    bookingId: string,
    tx: Prisma.TransactionClient,
    skipBookingChange = false,
  ): Promise<ConfirmedBookingWithTickets> {
    if (!skipBookingChange) {
      const change = await tx.bookingChange.findUnique({
        where: { targetBookingId: bookingId },
        select: { id: true, status: true },
      });
      if (change?.status === BookingChangeStatus.PENDING_PAYMENT) {
        return this.completeBookingChangeInTx(change.id, tx);
      }
      if (change && change.status !== BookingChangeStatus.COMPLETED) {
        throw new ConflictException('This booking change is no longer active.');
      }
    }

    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        bookingReference: true,
        attendeeId: true,
        eventId: true,
        ticketTierId: true,
        quantity: true,
        occupantsCount: true,
        totalAmountKes: true,
        amountDueKes: true,
        promoAppliedKes: true,
        status: true,
        confirmedAt: true,
        eTickets: { select: { ticketIndex: true } },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found for payment confirmation');

    const seatsCount = this.getSeatsForBooking(booking);

    if (booking.status === BookingStatus.CONFIRMED) {
      const eTickets = await this.issueTicketsForBooking(tx, booking, booking.eTickets);
      return { ...booking, eTickets };
    }

    const confirmedAt = new Date();
    const transitioned = await tx.booking.updateMany({
      where: {
        id: booking.id,
        status: {
          in: [
            BookingStatus.PENDING,
            BookingStatus.PAYMENT_RECEIVED,
            BookingStatus.EXPIRED,
            BookingStatus.FAILED,
          ],
        },
      },
      data: {
        status: BookingStatus.CONFIRMED,
        confirmedAt,
        cancelledAt: null,
        cancellationReason: null,
      },
    });

    if (transitioned.count > 0) {
      await this.confirmReservationToSold(
        tx,
        booking.ticketTierId,
        seatsCount,
        booking.status === BookingStatus.PENDING,
      );
    }

    const eTickets = await this.issueTicketsForBooking(tx, booking, booking.eTickets);
    return { ...booking, status: BookingStatus.CONFIRMED, confirmedAt, eTickets };
  }

  async confirmBookingPayment(
    bookingId: string,
    txClient?: Prisma.TransactionClient,
    skipBookingChange = false,
  ): Promise<ConfirmedBookingWithTickets> {
    const result = txClient
      ? await this.confirmBookingPaymentInTx(bookingId, txClient, skipBookingChange)
      : await this.prisma.$transaction((tx) =>
          this.confirmBookingPaymentInTx(bookingId, tx, skipBookingChange),
        );

    await this.notifySafely({
      userId: result.attendeeId,
      type: 'BOOKING_CONFIRMED',
      title: 'Ticket Confirmed',
      message: `Booking ${result.bookingReference} is confirmed and your e-tickets are ready.`,
      metadata: {
        bookingId: result.id,
        bookingReference: result.bookingReference,
        eventId: result.eventId,
        ticketCount: result.eTickets.length,
      },
    });

    return result;
  }
}