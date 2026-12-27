import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BookingStatus,
  EventStatus,
  GroupPricingMode,
  MpesaLedgerStatus,
  PaymentClaimStatus,
  PaymentMethodApi,
  PaymentMethodType,
  PaymentStatus,
  PaymentType,
  Prisma,
  TicketStatus,
} from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateBookingDto } from './dto/create-booking.dto';
import { BookingFilterDto } from './dto/booking-filter.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CheckInTicketDto } from './dto/check-in-ticket.dto';

const HOLD_MINUTES = 5;
const EXPIRY_SWEEP_COOLDOWN_MS = 5000;

const BOOKING_EVENT_SUMMARY_SELECT = {
  id: true,
  title: true,
  slug: true,
  venueName: true,
  county: true,
  startsAt: true,
  endsAt: true,
  coverImageUrl: true,
} as const;

const BOOKING_TIER_SELECT = {
  id: true,
  name: true,
  priceKes: true,
  isGroupSubgroup: true,
  groupCategory: true,
  occupantsPerUnit: true,
  pricingMode: true,
} as const;

const ATTENDEE_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
} as const;

const TICKET_SELECT = {
  id: true,
  bookingId: true,
  ticketIndex: true,
  ticketCode: true,
  qrToken: true,
  guestName: true,
  guestPhone: true,
  status: true,
  issuedAt: true,
  scannedAt: true,
} as const;

type BookingSeatSource = {
  quantity: number;
  occupantsCount?: number | null;
};

type PaymentMethodCandidate = {
  methodType: PaymentMethodType;
  shortcode: string | null;
  accountNumber: string | null;
  phoneNumber: string | null;
};

type PaymentClaimInput = {
  bookingId: string;
  userId: string;
  receiptCode: string;
  smsSha256: string;
  status: PaymentClaimStatus;
  ledgerTxId?: string | null;
  mismatchReason?: string | null;
};

type ParsedMpesaSms = {
  receiptCode: string | null;
  amountKes: number | null;
  phones: string[];
  shortcode: string | null;
  accountRef: string | null;
  destinationKind: 'PAYBILL' | 'TILL' | 'PHONE' | null;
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

  private normalizeKenyanPhone(raw?: string | null): string | null {
    if (!raw) return null;
    const digits = raw.replace(/\D/g, '');
    if (/^254[17]\d{8}$/.test(digits)) return digits;
    if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
    if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
    return null;
  }

  private normalizeRef(raw?: string | null): string {
    return (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private hashSms(smsText: string): string {
    return createHash('sha256')
      .update(smsText.replace(/\s+/g, ' ').trim())
      .digest('hex');
  }

  private parseMpesaSms(smsText: string): ParsedMpesaSms {
    const cleaned = smsText.replace(/\s+/g, ' ').trim();
    const codeMatch =
      cleaned.match(/\b([A-Z0-9]{10})\b(?=\s+Confirmed)/i) ??
      cleaned.match(
        /\b(?:M-?Pesa\s+(?:receipt|code|ref)[:\s-]*)?([A-Z0-9]{10})\b/i,
      );
    const amountMatch = cleaned.match(
      /\b(?:Ksh|KES)\s*([\d,]+(?:\.\d{1,2})?)/i,
    );
    const rawPhones = cleaned.match(/(?:\+?254|0)[17]\d{8}/g) ?? [];
    const phones = Array.from(
      new Set(
        rawPhones
          .map((p) => this.normalizeKenyanPhone(p))
          .filter((p): p is string => Boolean(p)),
      ),
    );
    const parsedAmount = amountMatch
      ? Number.parseFloat(amountMatch[1].replace(/,/g, ''))
      : null;

    const paybillMatch = cleaned.match(
      /\b(?:pay\s*bill|paybill)\s*(?:no\.?|number)?[:\s-]*(\d{4,9})\b/i,
    );
    const tillMatch = cleaned.match(
      /\b(?:till(?:\s*(?:no\.?|number))?|buy\s*goods)\s*[:\s-]*(\d{4,9})\b/i,
    );
    const accountMatch = cleaned.match(
      /\b(?:account(?:\s*(?:no\.?|number))?|acc\.?)\s*[:\s-]*([A-Z0-9_-]{2,40})\b/i,
    );

    let shortcode: string | null = null;
    let destinationKind: ParsedMpesaSms['destinationKind'] = null;

    if (paybillMatch) {
      shortcode = paybillMatch[1];
      destinationKind = 'PAYBILL';
    } else if (tillMatch) {
      shortcode = tillMatch[1];
      destinationKind = 'TILL';
    } else if (
      phones.length > 0 &&
      /\b(?:sent\s+to|paid\s+to|pochi)\b/i.test(cleaned)
    ) {
      shortcode = phones[0];
      destinationKind = 'PHONE';
    }

    return {
      receiptCode: codeMatch ? codeMatch[1].toUpperCase() : null,
      amountKes:
        parsedAmount !== null && Number.isFinite(parsedAmount)
          ? parsedAmount
          : null,
      phones,
      shortcode,
      accountRef: accountMatch ? accountMatch[1].trim() : null,
      destinationKind,
    };
  }

  private matchesAnyPaymentMethod(
    parsed: ParsedMpesaSms,
    methods: PaymentMethodCandidate[],
    bookingReference: string,
  ): { ok: boolean; reason?: string } {
    if (!methods.length) return { ok: true };

    const parsedCode = (parsed.shortcode ?? '').replace(/\D/g, '');
    const parsedAcc = this.normalizeRef(parsed.accountRef);
    const parsedPhone =
      this.normalizeKenyanPhone(parsed.shortcode) || parsed.phones[0] || null;
    let reason = 'RECIPIENT_MISMATCH';

    for (const m of methods) {
      const code = (m.shortcode ?? '').replace(/\D/g, '');
      if (m.methodType === PaymentMethodType.PAYBILL) {
        if (parsedCode && code && parsedCode !== code) {
          reason = `RECIPIENT_MISMATCH: expected Paybill ${code}, got ${parsedCode}`;
          continue;
        }
        const expectedAcc = this.normalizeRef(
          m.accountNumber || bookingReference,
        );
        if (parsedAcc && expectedAcc && parsedAcc !== expectedAcc) {
          reason = `ACCOUNT_MISMATCH: expected ${expectedAcc}, got ${parsedAcc}`;
          continue;
        }
        return { ok: true };
      }
      if (m.methodType === PaymentMethodType.TILL) {
        if (parsedCode && code && parsedCode !== code) {
          reason = `RECIPIENT_MISMATCH: expected Till ${code}, got ${parsedCode}`;
          continue;
        }
        return { ok: true };
      }
      const expectedPhone = this.normalizeKenyanPhone(
        m.phoneNumber || m.shortcode,
      );
      if (
        parsed.destinationKind === 'PHONE' &&
        expectedPhone &&
        parsedPhone &&
        expectedPhone !== parsedPhone
      ) {
        reason = `RECIPIENT_MISMATCH: expected ${expectedPhone}, got ${parsedPhone}`;
        continue;
      }
      return { ok: true };
    }

    return { ok: false, reason };
  }

  private async createPaymentClaim(
    tx: Prisma.TransactionClient | PrismaService,
    input: PaymentClaimInput,
  ) {
    await tx.paymentClaim.create({
      data: {
        bookingId: input.bookingId,
        userId: input.userId,
        ledgerTxId: input.ledgerTxId ?? null,
        receiptCode: input.receiptCode,
        smsSha256: input.smsSha256,
        status: input.status,
        mismatchReason: input.mismatchReason ?? null,
      },
    });
  }

  private async upsertTicketPayment(
    tx: Prisma.TransactionClient,
    params: {
      bookingId: string;
      receiptCode: string;
      amountKes: number;
      status: PaymentStatus;
      phone?: string | null;
      billReference?: string | null;
      processedAt?: Date;
    },
  ) {
    await tx.payment.upsert({
      where: { mpesaReceipt: params.receiptCode },
      update: {
        booking: { connect: { id: params.bookingId } },
        status: params.status,
        amountKes: params.amountKes,
        ...(params.processedAt ? { processedAt: params.processedAt } : {}),
      },
      create: {
        bookingId: params.bookingId,
        paymentType: PaymentType.TICKET_PAYMENT,
        method: PaymentMethodApi.MPESA_C2B,
        amountKes: params.amountKes,
        mpesaReceipt: params.receiptCode,
        mpesaPhone: params.phone ?? null,
        billReference: params.billReference ?? null,
        status: params.status,
        processedAt: params.processedAt ?? null,
      },
    });
  }

  private async releaseReservation(
    tx: Prisma.TransactionClient,
    ticketTierId: string,
    seats: number,
  ): Promise<void> {
    if (seats <= 0) return;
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

  private async issueTicketsForBooking(
    tx: Prisma.TransactionClient,
    booking: { id: string; quantity: number; occupantsCount?: number | null },
    existingTickets: Array<{ ticketIndex: number }> = [],
  ) {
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
      // Notification failures must not roll back booking transitions
    }
  }

  private async expireBookingsInTx(
    tx: Prisma.TransactionClient,
    bookings: Array<{
      id: string;
      ticketTierId: string;
      quantity: number;
      occupantsCount: number;
    }>,
  ): Promise<void> {
    if (bookings.length === 0) return;

    const updated = await tx.booking.updateMany({
      where: { id: { in: bookings.map((b) => b.id) }, status: BookingStatus.PENDING },
      data: {
        status: BookingStatus.EXPIRED,
        cancellationReason: `${HOLD_MINUTES}-minute reservation hold expired`,
      },
    });
    if (updated.count === 0) return;

    const seatsByTier = new Map<string, number>();
    for (const booking of bookings) {
      seatsByTier.set(
        booking.ticketTierId,
        (seatsByTier.get(booking.ticketTierId) ?? 0) + this.getSeatsForBooking(booking),
      );
    }

    await Promise.all(
      Array.from(seatsByTier.entries()).map(([tierId, seats]) =>
        this.releaseReservation(tx, tierId, seats),
      ),
    );
  }

  private async expireSingleBookingIfDue(bookingId: string): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findFirst({
        where: { id: bookingId, status: BookingStatus.PENDING, expiresAt: { lte: now } },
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
  }): Promise<void> {
    const isScoped = Boolean(filter?.eventId || filter?.ticketTierId || filter?.attendeeId);
    const nowMs = Date.now();

    if (!isScoped && !filter?.force) {
      if (nowMs - this.lastGlobalSweepAt < EXPIRY_SWEEP_COOLDOWN_MS) return;
      this.lastGlobalSweepAt = nowMs;
    }

    const expiredBookings = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.PENDING,
        expiresAt: { lte: new Date(nowMs) },
        ...(filter?.eventId ? { eventId: filter.eventId } : {}),
        ...(filter?.ticketTierId ? { ticketTierId: filter.ticketTierId } : {}),
        ...(filter?.attendeeId ? { attendeeId: filter.attendeeId } : {}),
      },
      select: { id: true, ticketTierId: true, quantity: true, occupantsCount: true },
    });
    if (expiredBookings.length === 0) return;

    await this.prisma.$transaction(async (tx) => {
      await this.expireBookingsInTx(tx, expiredBookings);
    });
  }

  async createBooking(attendeeId: string, dto: CreateBookingDto) {
    await this.expireStaleBookings({ eventId: dto.eventId, ticketTierId: dto.ticketTierId });

    const now = new Date();
    const expiresAt = new Date(now.getTime() + HOLD_MINUTES * 60 * 1000);

    const booking = await this.prisma.$transaction(async (tx) => {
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
        throw new BadRequestException(`Event is not open for bookings (current status: ${event.status})`);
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
          throw new BadRequestException('Booking exceeds the total available tickets/capacity for this event');
        }
      }

      const reservedTier = await tx.ticketTier.updateMany({
        where: { id: lockedTier.id, version: lockedTier.version },
        data: { quantityReserved: { increment: seatsRequested }, version: { increment: 1 } },
      });
      if (reservedTier.count === 0) {
        throw new ConflictException('Ticket inventory changed concurrently. Please try again.');
      }

      const unitPriceKes = lockedTier.price_kes;
      const isBundleFixed =
        lockedTier.is_group_subgroup && lockedTier.pricing_mode === GroupPricingMode.BUNDLE_FIXED;
      const totalAmountKes = isBundleFixed ? unitPriceKes * dto.quantity : unitPriceKes * seatsRequested;
      const isFree = totalAmountKes === 0;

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
          status: isFree ? BookingStatus.CONFIRMED : BookingStatus.PENDING,
          expiresAt,
          confirmedAt: isFree ? now : null,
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
          status: true,
          claimedReceiptCode: true,
          verificationNote: true,
          expiresAt: true,
          confirmedAt: true,
          createdAt: true,
          event: { select: BOOKING_EVENT_SUMMARY_SELECT },
          ticketTier: { select: BOOKING_TIER_SELECT },
          eTickets: { select: TICKET_SELECT, orderBy: { ticketIndex: 'asc' } },
          payments: {
            select: { id: true, status: true, amountKes: true, mpesaReceipt: true, method: true, createdAt: true },
          },
        },
      });

      if (isFree) {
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
        ? `Your free booking ${booking.bookingReference} (${booking.occupantsCount} ticket(s)) for ${booking.event.title} is confirmed.`
        : `Booking ${booking.bookingReference} (${booking.occupantsCount} ticket(s) under ${booking.ticketTier.name}) is reserved for ${HOLD_MINUTES} minutes. Complete payment to confirm.`,
      metadata: { bookingId: booking.id, bookingReference: booking.bookingReference, eventId: booking.eventId },
    });

    return booking;
  }

  async listMyBookings(attendeeId: string, filter?: BookingFilterDto) {
    await this.expireStaleBookings({ attendeeId, ...(filter?.eventId ? { eventId: filter.eventId } : {}) });

    return this.prisma.booking.findMany({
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
        status: true,
        claimedReceiptCode: true,
        verificationNote: true,
        expiresAt: true,
        confirmedAt: true,
        cancelledAt: true,
        cancellationReason: true,
        createdAt: true,
        event: { select: { ...BOOKING_EVENT_SUMMARY_SELECT, address: true } },
        ticketTier: { select: BOOKING_TIER_SELECT },
        payments: {
          select: { id: true, status: true, amountKes: true, mpesaReceipt: true, billReference: true, method: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        },
        eTickets: { select: TICKET_SELECT, orderBy: { ticketIndex: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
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
        status: true,
        claimedReceiptCode: true,
        verificationNote: true,
        expiresAt: true,
        confirmedAt: true,
        cancelledAt: true,
        cancellationReason: true,
        createdAt: true,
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
          select: { id: true, status: true, amountKes: true, mpesaReceipt: true, billReference: true, method: true, createdAt: true },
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
    return booking;
  }

  async cancelBooking(bookingId: string, userId: string, dto?: CancelBookingDto) {
    await this.expireSingleBookingIfDue(bookingId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { id: true, attendeeId: true, ticketTierId: true, quantity: true, occupantsCount: true, status: true },
      });
      if (!booking) throw new NotFoundException('Booking not found');
      if (booking.attendeeId !== userId) throw new ForbiddenException('You can only cancel your own bookings');

      if (
        booking.status !== BookingStatus.PENDING &&
        booking.status !== BookingStatus.PENDING_VERIFICATION &&
        booking.status !== BookingStatus.PAYMENT_RECEIVED
      ) {
        throw new BadRequestException(`Cannot cancel a booking with status ${booking.status}`);
      }

      const cancelled = await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: BookingStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: dto?.reason || 'Cancelled by attendee',
        },
        select: {
          id: true,
          bookingReference: true,
          status: true,
          cancelledAt: true,
          event: { select: { id: true, title: true } },
          ticketTier: { select: { id: true, name: true } },
        },
      });

      if (booking.status === BookingStatus.PENDING || booking.status === BookingStatus.PENDING_VERIFICATION) {
        await this.releaseReservation(tx, booking.ticketTierId, this.getSeatsForBooking(booking));
      }
      return cancelled;
    });

    await this.notifySafely({
      userId,
      type: 'BOOKING_CANCELLED',
      title: 'Booking Cancelled',
      message: `Booking ${updated.bookingReference} for ${updated.event.title} has been cancelled.`,
      metadata: { bookingId: updated.id, bookingReference: updated.bookingReference },
    });
    return updated;
  }

  async verifyPaymentBySms(bookingId: string, userId: string, smsText: string) {
    const parsed = this.parseMpesaSms(smsText);
    if (!parsed.receiptCode) {
      throw new BadRequestException('Could not extract an M-Pesa receipt code from SMS.');
    }

    const receiptCode = parsed.receiptCode;
    const smsSha256 = this.hashSms(smsText);

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        attendeeId: true,
        bookingReference: true,
        totalAmountKes: true,
        status: true,
        claimedReceiptCode: true,
        event: {
          select: {
            organizer: {
              select: {
                paymentMethods: {
                  where: { isActive: true },
                  orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
                  select: { methodType: true, shortcode: true, accountNumber: true, phoneNumber: true },
                },
              },
            },
          },
        },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.attendeeId !== userId) throw new ForbiddenException('You can only verify payment for your own bookings');
    if (booking.status === BookingStatus.CONFIRMED) {
      return {
        status: 'CONFIRMED' as const,
        receiptCode: booking.claimedReceiptCode ?? receiptCode,
        message: 'Booking is already confirmed.',
        redirectTo: `/tickets?bookingId=${encodeURIComponent(booking.id)}`,
        booking: await this.getBookingById(booking.id, userId),
      };
    }
    if (booking.status === BookingStatus.CANCELLED || booking.status === BookingStatus.EXPIRED) {
      throw new BadRequestException(`Cannot verify payment for a ${booking.status.toLowerCase()} booking.`);
    }

    const methods = booking.event.organizer?.paymentMethods ?? [];
    const dest = this.matchesAnyPaymentMethod(parsed, methods, booking.bookingReference);
    if (!dest.ok) {
      await this.createPaymentClaim(this.prisma, {
        bookingId: booking.id,
        userId,
        receiptCode,
        smsSha256,
        status: PaymentClaimStatus.REJECTED,
        mismatchReason: dest.reason,
      });
      throw new BadRequestException('This M-Pesa message does not match the organizer payment destination for this booking.');
    }

    const parsedAmount = parsed.amountKes !== null ? Math.round(parsed.amountKes) : null;
    if (parsedAmount !== null && parsedAmount < booking.totalAmountKes) {
      await this.createPaymentClaim(this.prisma, {
        bookingId: booking.id,
        userId,
        receiptCode,
        smsSha256,
        status: PaymentClaimStatus.REJECTED,
        mismatchReason: `AMOUNT_MISMATCH: expected ${booking.totalAmountKes}, got ${parsedAmount}`,
      });
      throw new BadRequestException(
        `SMS amount (KES ${parsed.amountKes}) is less than booking total (KES ${booking.totalAmountKes})`,
      );
    }

    const now = new Date();
    const amountKes = parsedAmount ?? booking.totalAmountKes;

    const txStatus = await this.prisma.$transaction(async (tx) => {
      const conflict = await tx.paymentClaim.findFirst({
        where: {
          receiptCode,
          bookingId: { not: booking.id },
          status: { in: [PaymentClaimStatus.VERIFIED, PaymentClaimStatus.PENDING_REVIEW] },
        },
        select: { id: true },
      });
      if (conflict) {
        throw new ConflictException('This M-Pesa receipt code has already been claimed by another booking.');
      }

      const ledgerTx = await tx.mpesaLedgerTransaction.findUnique({ where: { receiptCode } });

      if (ledgerTx) {
        if (ledgerTx.claimedBookingId && ledgerTx.claimedBookingId !== booking.id) {
          throw new ConflictException('This M-Pesa receipt code has already been allocated to another booking.');
        }

        const expectedCodes = methods
          .map((m) => (m.shortcode || m.phoneNumber || '').replace(/\D/g, ''))
          .filter(Boolean);
        const ledgerCode = ledgerTx.shortcode.replace(/\D/g, '');
        if (expectedCodes.length && ledgerCode && !expectedCodes.includes(ledgerCode)) {
          await this.createPaymentClaim(tx, {
            bookingId: booking.id,
            userId,
            ledgerTxId: ledgerTx.id,
            receiptCode,
            smsSha256,
            status: PaymentClaimStatus.REJECTED,
            mismatchReason: `LEDGER_SHORTCODE_MISMATCH: expected ${expectedCodes.join('/')}, got ${ledgerCode}`,
          });
          throw new BadRequestException('Ledger M-Pesa payment was sent to a different recipient than this event organizer.');
        }

        if (ledgerTx.amountKes < booking.totalAmountKes) {
          await this.createPaymentClaim(tx, {
            bookingId: booking.id,
            userId,
            ledgerTxId: ledgerTx.id,
            receiptCode,
            smsSha256,
            status: PaymentClaimStatus.REJECTED,
            mismatchReason: `LEDGER_AMOUNT_MISMATCH: expected ${booking.totalAmountKes}, got ${ledgerTx.amountKes}`,
          });
          throw new BadRequestException(
            `Ledger payment (KES ${ledgerTx.amountKes}) is less than booking total (KES ${booking.totalAmountKes}).`,
          );
        }

        await tx.mpesaLedgerTransaction.update({
          where: { id: ledgerTx.id },
          data: { claimedBookingId: booking.id, status: MpesaLedgerStatus.ALLOCATED },
        });
        await tx.booking.update({
          where: { id: booking.id },
          data: { claimedReceiptCode: receiptCode, verificationNote: 'Matched M-Pesa ledger transaction.' },
        });
        await this.createPaymentClaim(tx, {
          bookingId: booking.id,
          userId,
          ledgerTxId: ledgerTx.id,
          receiptCode,
          smsSha256,
          status: PaymentClaimStatus.VERIFIED,
        });
        await this.upsertTicketPayment(tx, {
          bookingId: booking.id,
          receiptCode,
          amountKes: ledgerTx.amountKes,
          status: PaymentStatus.SUCCESS,
          phone: ledgerTx.payerPhoneMasked ?? parsed.phones[0] ?? null,
          billReference: ledgerTx.accountRef ?? booking.bookingReference,
          processedAt: now,
        });
        await this.confirmBookingPayment(booking.id, tx);
        return 'CONFIRMED' as const;
      }

      await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: BookingStatus.PENDING_VERIFICATION,
          claimedReceiptCode: receiptCode,
          verificationNote: 'Receipt submitted; awaiting M-Pesa ledger callback or organizer reconciliation.',
        },
      });
      await this.createPaymentClaim(tx, {
        bookingId: booking.id,
        userId,
        receiptCode,
        smsSha256,
        status: PaymentClaimStatus.PENDING_REVIEW,
      });
      await this.upsertTicketPayment(tx, {
        bookingId: booking.id,
        receiptCode,
        amountKes,
        status: PaymentStatus.PENDING_REVIEW,
        phone: parsed.phones[0] ?? null,
        billReference: booking.bookingReference,
      });
      return 'PENDING_VERIFICATION' as const;
    });

    const latest = await this.getBookingById(booking.id, userId);
    if (txStatus === 'PENDING_VERIFICATION') {
      return {
        status: 'PENDING_VERIFICATION' as const,
        receiptCode,
        message: 'Receipt recorded. Awaiting M-Pesa ledger reconciliation before confirming your tickets.',
        booking: latest,
      };
    }

    return {
      status: 'CONFIRMED' as const,
      receiptCode,
      message: 'Transaction & booking complete — proceed to your tickets page.',
      redirectTo: `/tickets?bookingId=${encodeURIComponent(booking.id)}`,
      booking: latest,
    };
  }

  async listEventBookingsForOrganizer(
    eventId: string,
    userId: string,
    userRole?: string,
    filter?: BookingFilterDto & { q?: string },
  ) {
    const [event] = await Promise.all([
      this.prisma.event.findUnique({
        where: { id: eventId },
        select: { id: true, title: true, organizer: { select: { id: true, userId: true, businessName: true } } },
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
                { attendee: { is: { OR: [
                  { fullName: { contains: search, mode: 'insensitive' } },
                  { email: { contains: search, mode: 'insensitive' } },
                  { phone: { contains: search, mode: 'insensitive' } },
                ] } } },
                { eTickets: { some: { OR: [
                  { ticketCode: { contains: search, mode: 'insensitive' } },
                  { guestName: { contains: search, mode: 'insensitive' } },
                ] } } },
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
          select: { id: true, ticketIndex: true, ticketCode: true, guestName: true, guestPhone: true, status: true, scannedAt: true },
          orderBy: { ticketIndex: 'asc' },
        },
        payments: {
          select: { id: true, status: true, amountKes: true, mpesaReceipt: true, method: true, createdAt: true },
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
          b.status === BookingStatus.PENDING_VERIFICATION ||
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

  async checkInTicket(userId: string, userRole: string | undefined, dto: CheckInTicketDto) {
    const code = dto.ticketCode?.trim();
    const token = dto.qrToken?.trim();
    if (!code && !token) throw new BadRequestException('Provide either ticketCode or qrToken to check in a ticket');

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
            attendee: { select: { id: true, fullName: true, phone: true } },
            ticketTier: { select: { id: true, name: true, isGroupSubgroup: true, groupCategory: true, occupantsPerUnit: true } },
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
      throw new BadRequestException(`Cannot check in ticket because booking is ${ticket.booking.status}`);
    }
    if (ticket.status === TicketStatus.SCANNED) return { alreadyCheckedIn: true, ticket };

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

    return { alreadyCheckedIn: false, ticket: updatedTicket };
  }

  async confirmBookingPayment(bookingId: string, txClient?: Prisma.TransactionClient) {
    const run = async (tx: Prisma.TransactionClient) => {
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
          status: true,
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
              BookingStatus.PENDING_VERIFICATION,
              BookingStatus.PAYMENT_RECEIVED,
              BookingStatus.EXPIRED,
            ],
          },
        },
        data: { status: BookingStatus.CONFIRMED, confirmedAt, cancelledAt: null, cancellationReason: null },
      });

      if (transitioned.count > 0) {
        await this.confirmReservationToSold(
          tx,
          booking.ticketTierId,
          seatsCount,
          booking.status === BookingStatus.PENDING ||
            booking.status === BookingStatus.PENDING_VERIFICATION,
        );
      }

      const eTickets = await this.issueTicketsForBooking(tx, booking, booking.eTickets);
      return { ...booking, status: BookingStatus.CONFIRMED, confirmedAt, eTickets };
    };

    const result = txClient ? await run(txClient) : await this.prisma.$transaction(run);

    await this.notifySafely({
      userId: result.attendeeId,
      type: 'BOOKING_CONFIRMED',
      title: 'Ticket Confirmed',
      message: `Booking ${result.bookingReference} is confirmed and your e-tickets are ready.`,
      metadata: { bookingId: result.id, bookingReference: result.bookingReference, eventId: result.eventId },
    });

    return result;
  }
}