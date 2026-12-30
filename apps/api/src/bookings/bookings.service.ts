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
const VERIFICATION_WINDOW_MS = 60_000;
const VERIFICATION_POLL_INTERVAL_MS = 3000;

const BOOKING_EVENT_SUMMARY_SELECT = {
  id: true,
  title: true,
  paymentMode: true,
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

type PaymentEventSource =
  'SMS' | 'C2B_CALLBACK' | 'STK_CALLBACK' | 'MANUAL' | 'SYSTEM';

type VerificationAttemptStatus =
  'PENDING' | 'CONFIRMED' | 'TIMED_OUT' | 'REJECTED';

type VerificationAttemptResult = {
  attemptId: string;
  status: VerificationAttemptStatus;
  expiresAt: Date;
  message: string;
  pollUrl?: string;
  retryable?: boolean;
  redirectTo?: string;
  booking?: unknown;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
    return (raw ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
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

  private async logPaymentEvent(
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
      // Event logging must never break the main flow.
    }
  }

  private async createPaymentClaim(
    tx: Prisma.TransactionClient | PrismaService,
    input: PaymentClaimInput,
  ) {
    return tx.paymentClaim.create({
      data: {
        bookingId: input.bookingId,
        userId: input.userId,
        ledgerTxId: input.ledgerTxId ?? null,
        receiptCode: input.receiptCode,
        smsSha256: input.smsSha256,
        status: input.status,
        mismatchReason: input.mismatchReason ?? null,
      },
      select: { id: true },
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
      where: {
        id: { in: bookings.map((b) => b.id) },
        status: BookingStatus.PENDING,
      },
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
        (seatsByTier.get(booking.ticketTierId) ?? 0) +
          this.getSeatsForBooking(booking),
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
        where: {
          id: bookingId,
          status: BookingStatus.PENDING,
          expiresAt: { lte: now },
        },
        select: {
          id: true,
          ticketTierId: true,
          quantity: true,
          occupantsCount: true,
        },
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
    const isScoped = Boolean(
      filter?.eventId || filter?.ticketTierId || filter?.attendeeId,
    );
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
      select: {
        id: true,
        ticketTierId: true,
        quantity: true,
        occupantsCount: true,
      },
    });
    if (expiredBookings.length === 0) return;

    await this.prisma.$transaction(async (tx) => {
      await this.expireBookingsInTx(tx, expiredBookings);
    });
  }

  async createBooking(attendeeId: string, dto: CreateBookingDto) {
    await this.expireStaleBookings({
      eventId: dto.eventId,
      ticketTierId: dto.ticketTierId,
    });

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
      if (
        event.status !== EventStatus.APPROVED &&
        event.status !== EventStatus.LIVE
      ) {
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
      if (!lockedTier)
        throw new NotFoundException(
          'Ticket tier not found for the specified event',
        );
      if (!lockedTier.is_active)
        throw new BadRequestException('This ticket tier is currently inactive');
      if (lockedTier.is_group_subgroup && !event.allowGroupBookings) {
        throw new BadRequestException(
          'Group bookings are not enabled for this event',
        );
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
        lockedTier.quantity_total -
        lockedTier.quantity_sold -
        lockedTier.quantity_reserved;
      if (seatsRequested > availableForTier) {
        throw new BadRequestException(
          `Only ${Math.max(0, availableForTier)} ticket(s) remaining in ${lockedTier.name} (${seatsRequested} required)`,
        );
      }

      const eventCaps = [
        event.maxAttendees,
        event.totalTicketsAvailable,
      ].filter((cap): cap is number => cap !== null && cap !== undefined);
      if (eventCaps.length > 0) {
        await tx.$executeRaw`SELECT id FROM events WHERE id = ${event.id}::uuid FOR UPDATE`;
        const totals = await tx.ticketTier.aggregate({
          where: { eventId: event.id },
          _sum: { quantitySold: true, quantityReserved: true },
        });
        const committed =
          (totals._sum.quantitySold ?? 0) + (totals._sum.quantityReserved ?? 0);
        if (committed + seatsRequested > Math.min(...eventCaps)) {
          throw new BadRequestException(
            'Booking exceeds the total available tickets/capacity for this event',
          );
        }
      }

      const reservedTier = await tx.ticketTier.updateMany({
        where: { id: lockedTier.id, version: lockedTier.version },
        data: {
          quantityReserved: { increment: seatsRequested },
          version: { increment: 1 },
        },
      });
      if (reservedTier.count === 0) {
        throw new ConflictException(
          'Ticket inventory changed concurrently. Please try again.',
        );
      }

      const unitPriceKes = lockedTier.price_kes;
      const isBundleFixed =
        lockedTier.is_group_subgroup &&
        lockedTier.pricing_mode === GroupPricingMode.BUNDLE_FIXED;
      const totalAmountKes = isBundleFixed
        ? unitPriceKes * dto.quantity
        : unitPriceKes * seatsRequested;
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
            select: {
              id: true,
              status: true,
              amountKes: true,
              mpesaReceipt: true,
              method: true,
              createdAt: true,
            },
          },
        },
      });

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
          isFree,
        },
      });

      if (isFree) {
        await this.confirmReservationToSold(
          tx,
          lockedTier.id,
          seatsRequested,
          true,
        );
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
      metadata: {
        bookingId: booking.id,
        bookingReference: booking.bookingReference,
        eventId: booking.eventId,
      },
    });

    return booking;
  }

  async listMyBookings(attendeeId: string, filter?: BookingFilterDto) {
    await this.expireStaleBookings({
      attendeeId,
      ...(filter?.eventId ? { eventId: filter.eventId } : {}),
    });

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
    if (!canAccess)
      throw new ForbiddenException('You do not have access to this booking');
    return booking;
  }

  async getBookingPaymentInfo(
    bookingId: string,
    userId: string,
    userRole?: string,
  ) {
    const booking = await this.getBookingById(bookingId, userId, userRole);
    return {
      paybill: process.env.MPESA_SHORTCODE || '',
      accountNumber: booking.bookingReference,
      amountKes: booking.totalAmountKes,
      displayName: 'ShereheConnect',
      instructions: [
        'Dial *334# or open the M-Pesa app.',
        'Select Lipa na M-Pesa -> Pay Bill.',
        `Enter Paybill ${process.env.MPESA_SHORTCODE || ''}.`,
        `Enter Account Number ${booking.bookingReference}.`,
        `Enter the exact amount KES ${booking.totalAmountKes}.`,
        'Enter your M-Pesa PIN and confirm.',
      ],
    };
  }

  async cancelBooking(
    bookingId: string,
    userId: string,
    dto?: CancelBookingDto,
  ) {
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
          status: true,
        },
      });
      if (!booking) throw new NotFoundException('Booking not found');
      if (booking.attendeeId !== userId)
        throw new ForbiddenException('You can only cancel your own bookings');

      const cancellableStatuses: BookingStatus[] = [
        BookingStatus.PENDING,
        BookingStatus.PENDING_VERIFICATION,
        BookingStatus.PAYMENT_RECEIVED,
      ];
      if (!cancellableStatuses.includes(booking.status)) {
        throw new BadRequestException(
          `Cannot cancel a booking with status ${booking.status}`,
        );
      }

      const transitioned = await tx.booking.updateMany({
        where: { id: booking.id, status: { in: cancellableStatuses } },
        data: {
          status: BookingStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: dto?.reason || 'Cancelled by attendee',
        },
      });
      if (transitioned.count === 0) {
        throw new ConflictException(
          'Booking status changed concurrently. Please retry.',
        );
      }

      if (
        booking.status === BookingStatus.PENDING ||
        booking.status === BookingStatus.PENDING_VERIFICATION
      ) {
        await this.releaseReservation(
          tx,
          booking.ticketTierId,
          this.getSeatsForBooking(booking),
        );
      }

      await this.logPaymentEvent(tx, {
        bookingId: booking.id,
        eventType: 'BOOKING_CANCELLED',
        actorId: userId,
        source: 'SYSTEM',
        reason: dto?.reason || 'Cancelled by attendee',
      });

      return tx.booking.findUnique({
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
    });

    if (!updated)
      throw new NotFoundException('Booking not found after cancellation');

    await this.notifySafely({
      userId,
      type: 'BOOKING_CANCELLED',
      title: 'Booking Cancelled',
      message: `Booking ${updated.bookingReference} for ${updated.event.title} has been cancelled.`,
      metadata: {
        bookingId: updated.id,
        bookingReference: updated.bookingReference,
      },
    });
    return updated;
  }

  /**
   * Verify an M-Pesa SMS. Flow:
   *  1. Instant validation (parse, destination, amount, receipt conflict)
   *     → throws specific, retryable 400/409.
   *  2. Fast path — ledger row already exists → confirm synchronously
   *     and issue tickets immediately.
   *  3. Slow path — create PaymentVerificationAttempt with 60s expiresAt,
   *     return PENDING with pollUrl. Booking moves to PENDING_VERIFICATION.
   *  4. Background window polls ledger for 60s.
   *     - match → CONFIRMED (tickets issued)
   *     - 60s elapsed → TIMED_OUT (retryable; booking stays alive)
   *
   * IMPORTANT: EXPIRED and FAILED bookings can also be re-verified.
   *   The hold may have lapsed (EXPIRED) or a prior attempt may have hard-failed
   *   (FAILED), but the user might still have a valid M-Pesa receipt. The
   *   confirm path accepts EXPIRED/FAILED and re-issues tickets when the
   *   ledger matches. Only CANCELLED is terminal.
   */
  async verifyPaymentBySms(
    bookingId: string,
    userId: string,
    smsText: string,
  ): Promise<VerificationAttemptResult> {
    if (process.env.ALLOW_LEGACY_SMS_VERIFY !== 'true') {
      throw new BadRequestException(
        'Manual SMS verification is disabled. Payments are confirmed automatically via M-Pesa. Please retry your payment.',
      );
    }
    await this.expireSingleBookingIfDue(bookingId);

    const parsed = this.parseMpesaSms(smsText);

    if (!parsed.receiptCode) {
      await this.logPaymentEvent(this.prisma, {
        bookingId,
        eventType: 'SMS_PARSE_FAILED',
        actorId: userId,
        source: 'SMS',
        reason: 'No receipt code extracted',
      });
      throw new BadRequestException(
        'Could not extract an M-Pesa receipt code. Paste the full M-Pesa confirmation SMS and try again.',
      );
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
        expiresAt: true,
        event: {
          select: {
            organizer: {
              select: {
                paymentMethods: {
                  where: { isActive: true },
                  orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
                  select: {
                    methodType: true,
                    shortcode: true,
                    accountNumber: true,
                    phoneNumber: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.attendeeId !== userId) {
      throw new ForbiddenException(
        'You can only verify payment for your own bookings',
      );
    }

    await this.logPaymentEvent(this.prisma, {
      bookingId: booking.id,
      eventType: 'SMS_PARSED',
      actorId: userId,
      source: 'SMS',
      receiptCode,
      amountKes:
        parsed.amountKes !== null ? Math.round(parsed.amountKes) : undefined,
      metadata: {
        destinationKind: parsed.destinationKind,
        shortcode: parsed.shortcode,
        accountRef: parsed.accountRef,
      },
    });

    // Already CONFIRMED — return early (idempotent)
    if (booking.status === BookingStatus.CONFIRMED) {
      return {
        attemptId: 'already-confirmed',
        status: 'CONFIRMED',
        expiresAt: new Date(),
        message: 'Booking is already confirmed.',
        redirectTo: `/tickets?bookingId=${encodeURIComponent(booking.id)}`,
        booking: await this.getBookingById(booking.id, userId),
      };
    }

    // CANCELLED is terminal — no re-verification possible.
    if (booking.status === BookingStatus.CANCELLED) {
      throw new BadRequestException(
        'Cannot verify payment for a cancelled booking.',
      );
    }

    // EXPIRED / FAILED / PENDING / PENDING_VERIFICATION / PAYMENT_RECEIVED:
    // all allowed to proceed with verification. EXPIRED is the important
    // one — the hold lapsed, but the user may have already paid. The
    // confirm path accepts EXPIRED and will re-issue tickets + move the
    // booking to CONFIRMED when the ledger matches.

    const methods = booking.event.organizer?.paymentMethods ?? [];
    const dest = this.matchesAnyPaymentMethod(
      parsed,
      methods,
      booking.bookingReference,
    );
    if (!dest.ok) {
      await this.createPaymentClaim(this.prisma, {
        bookingId: booking.id,
        userId,
        receiptCode,
        smsSha256,
        status: PaymentClaimStatus.REJECTED,
        mismatchReason: dest.reason,
      });
      await this.logPaymentEvent(this.prisma, {
        bookingId: booking.id,
        eventType: 'DESTINATION_MISMATCH',
        actorId: userId,
        source: 'SMS',
        receiptCode,
        reason: dest.reason,
      });
      throw new BadRequestException(
        'This M-Pesa message does not match the organizer payment destination. Check the number/shortcode and paste again.',
      );
    }

    const parsedAmount =
      parsed.amountKes !== null ? Math.round(parsed.amountKes) : null;
    if (parsedAmount !== null && parsedAmount < booking.totalAmountKes) {
      const reason = `AMOUNT_MISMATCH: expected ${booking.totalAmountKes}, got ${parsedAmount}`;
      await this.createPaymentClaim(this.prisma, {
        bookingId: booking.id,
        userId,
        receiptCode,
        smsSha256,
        status: PaymentClaimStatus.REJECTED,
        mismatchReason: reason,
      });
      await this.logPaymentEvent(this.prisma, {
        bookingId: booking.id,
        eventType: 'AMOUNT_MISMATCH',
        actorId: userId,
        source: 'SMS',
        receiptCode,
        amountKes: parsedAmount,
        reason,
      });
      throw new BadRequestException(
        `SMS amount (KES ${parsed.amountKes}) is less than booking total (KES ${booking.totalAmountKes}). Paste the correct M-Pesa message and try again.`,
      );
    }

    const conflict = await this.prisma.paymentClaim.findFirst({
      where: {
        receiptCode,
        bookingId: { not: booking.id },
        status: {
          in: [PaymentClaimStatus.VERIFIED, PaymentClaimStatus.PENDING_REVIEW],
        },
      },
      select: { id: true },
    });
    if (conflict) {
      await this.logPaymentEvent(this.prisma, {
        bookingId: booking.id,
        eventType: 'RECEIPT_ALREADY_CLAIMED',
        actorId: userId,
        source: 'SMS',
        receiptCode,
        reason: 'Claimed by another booking',
      });
      throw new ConflictException(
        'This M-Pesa receipt code has already been claimed by another booking.',
      );
    }

    // Fast path: ledger row already exists → confirm immediately
    const ledgerTx = await this.prisma.mpesaLedgerTransaction.findUnique({
      where: { receiptCode },
    });
    if (ledgerTx) {
      await this.confirmFromLedger(
        booking.id,
        userId,
        receiptCode,
        smsSha256,
        parsed,
        ledgerTx,
      );
      const latest = await this.getBookingById(booking.id, userId);
      return {
        attemptId: 'fast-path',
        status: 'CONFIRMED',
        expiresAt: new Date(),
        message:
          'Transaction & booking complete — proceed to your tickets page.',
        redirectTo: `/tickets?bookingId=${encodeURIComponent(booking.id)}`,
        booking: latest,
      };
    }

    // Slow path: 60s bounded attempt
    const now = new Date();
    const expiresAt = new Date(now.getTime() + VERIFICATION_WINDOW_MS);
    const amountKes = parsedAmount ?? booking.totalAmountKes;

    let attempt: { id: string; expiresAt: Date };
    try {
      attempt = await this.prisma.$transaction(async (tx) => {
        const created = await tx.paymentVerificationAttempt.create({
          data: {
            bookingId: booking.id,
            userId,
            receiptCode,
            smsSha256,
            amountKes,
            status: 'PENDING',
            expiresAt,
          },
          select: { id: true, expiresAt: true },
        });

        // Do NOT write claimedReceiptCode here — @unique column belongs
        // to the final allocation (confirmFromLedgerTx / C2B callback).
        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: BookingStatus.PENDING_VERIFICATION,
            verificationNote: 'Checking M-Pesa confirmation…',
          },
        });

        await this.upsertTicketPayment(tx, {
          bookingId: booking.id,
          receiptCode,
          amountKes,
          status: PaymentStatus.PENDING_REVIEW,
          phone: parsed.phones[0] ?? null,
          billReference: booking.bookingReference,
        });

        await this.logPaymentEvent(tx, {
          bookingId: booking.id,
          eventType: 'VERIFICATION_ATTEMPT_STARTED',
          actorId: userId,
          source: 'SMS',
          receiptCode,
          amountKes,
          metadata: {
            attemptId: created.id,
            expiresAt: expiresAt.toISOString(),
          },
        });

        return created;
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        await this.logPaymentEvent(this.prisma, {
          bookingId: booking.id,
          eventType: 'VERIFICATION_ATTEMPT_RACE_LOST',
          actorId: userId,
          source: 'SMS',
          receiptCode,
          reason:
            'Unique constraint violation while starting verification attempt',
        });
        throw new ConflictException(
          'This M-Pesa receipt code has already been claimed by another booking.',
        );
      }
      throw err;
    }

    void this.runVerificationWindow(attempt.id);

    return {
      attemptId: attempt.id,
      status: 'PENDING',
      expiresAt,
      message: 'Checking your M-Pesa message. This takes up to 60 seconds.',
      pollUrl: `/bookings/${booking.id}/verify-payment/${attempt.id}`,
    };
  }

  /**
   * Background 60s window. Polls the ledger row every 3s.
   */
  private async runVerificationWindow(attemptId: string): Promise<void> {
    try {
      const attempt = await this.prisma.paymentVerificationAttempt.findUnique({
        where: { id: attemptId },
        select: {
          id: true,
          bookingId: true,
          userId: true,
          receiptCode: true,
          smsSha256: true,
          amountKes: true,
          status: true,
          expiresAt: true,
        },
      });
      if (!attempt || attempt.status !== 'PENDING') return;

      const deadline = attempt.expiresAt.getTime();

      while (Date.now() < deadline) {
        const ledger = await this.prisma.mpesaLedgerTransaction.findUnique({
          where: { receiptCode: attempt.receiptCode },
        });

        if (ledger) {
          try {
            await this.confirmFromLedgerById(attempt, ledger);
            return;
          } catch {
            // fall through to timeout if confirmation failed
          }
        }

        await sleep(VERIFICATION_POLL_INTERVAL_MS);
      }

      const current = await this.prisma.paymentVerificationAttempt.findUnique({
        where: { id: attemptId },
        select: { status: true },
      });
      if (current && current.status !== 'PENDING') return;

      await this.prisma.paymentVerificationAttempt.update({
        where: { id: attemptId },
        data: {
          status: 'TIMED_OUT',
          mismatchReason: 'NO_LEDGER_MATCH_WITHIN_60S',
        },
      });

      await this.logPaymentEvent(this.prisma, {
        bookingId: attempt.bookingId,
        eventType: 'VERIFICATION_TIMED_OUT',
        actorId: attempt.userId,
        source: 'SMS',
        receiptCode: attempt.receiptCode,
        reason: 'No ledger match within 60 seconds',
        metadata: { attemptId },
      });
    } catch {
      try {
        await this.prisma.paymentVerificationAttempt.update({
          where: { id: attemptId },
          data: {
            status: 'TIMED_OUT',
            mismatchReason: 'VERIFICATION_WINDOW_ERROR',
          },
        });
      } catch {
        // ignore
      }
    }
  }

  /**
   * Called by the C2B callback when a ledger row lands. Resolves any pending
   * attempt for that receipt immediately.
   */
  async resolveVerificationAttemptForReceipt(
    receiptCode: string,
  ): Promise<void> {
    try {
      const attempt = await this.prisma.paymentVerificationAttempt.findFirst({
        where: { receiptCode, status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          bookingId: true,
          userId: true,
          receiptCode: true,
          smsSha256: true,
          amountKes: true,
          expiresAt: true,
        },
      });
      if (!attempt) return;
      if (Date.now() > attempt.expiresAt.getTime()) return;

      const ledger = await this.prisma.mpesaLedgerTransaction.findUnique({
        where: { receiptCode },
      });
      if (!ledger) return;

      await this.confirmFromLedgerById(attempt, ledger);
    } catch {
      // Callback handlers must never throw on attempt resolution.
    }
  }

  /**
   * Frontend polls this every ~3s for up to 60s.
   */
  async getVerificationAttempt(
    bookingId: string,
    attemptId: string,
    userId: string,
  ): Promise<VerificationAttemptResult> {
    const attempt = await this.prisma.paymentVerificationAttempt.findFirst({
      where: { id: attemptId, bookingId, userId },
      select: {
        id: true,
        status: true,
        expiresAt: true,
        mismatchReason: true,
        createdAt: true,
      },
    });
    if (!attempt) throw new NotFoundException('Verification attempt not found');

    if (attempt.status === 'CONFIRMED') {
      return {
        attemptId: attempt.id,
        status: 'CONFIRMED',
        expiresAt: attempt.expiresAt,
        message: 'Payment confirmed. Your tickets are ready.',
        redirectTo: `/tickets?bookingId=${encodeURIComponent(bookingId)}`,
        booking: await this.getBookingById(bookingId, userId),
      };
    }

    if (attempt.status === 'TIMED_OUT') {
      return {
        attemptId: attempt.id,
        status: 'TIMED_OUT',
        expiresAt: attempt.expiresAt,
        retryable: true,
        message:
          'We could not confirm this M-Pesa message within 60 seconds. ' +
          'Your reservation is still held — check the SMS and paste it again. ' +
          'Do not pay twice; if you were debited it will be reconciled automatically.',
      };
    }

    if (attempt.status === 'REJECTED') {
      return {
        attemptId: attempt.id,
        status: 'REJECTED',
        expiresAt: attempt.expiresAt,
        retryable: true,
        message:
          attempt.mismatchReason ??
          'This M-Pesa message could not be verified. Check it and paste again.',
      };
    }

    const remainingMs = attempt.expiresAt.getTime() - Date.now();
    if (remainingMs <= 0) {
      await this.prisma.paymentVerificationAttempt
        .update({
          where: { id: attempt.id },
          data: {
            status: 'TIMED_OUT',
            mismatchReason: 'NO_LEDGER_MATCH_WITHIN_60S',
          },
        })
        .catch(() => undefined);

      return {
        attemptId: attempt.id,
        status: 'TIMED_OUT',
        expiresAt: attempt.expiresAt,
        retryable: true,
        message:
          'We could not confirm this M-Pesa message within 60 seconds. ' +
          'Your reservation is still held — check the SMS and paste it again. ' +
          'Do not pay twice; if you were debited it will be reconciled automatically.',
      };
    }

    return {
      attemptId: attempt.id,
      status: 'PENDING',
      expiresAt: attempt.expiresAt,
      message: 'Still checking your M-Pesa message…',
      pollUrl: `/bookings/${bookingId}/verify-payment/${attempt.id}`,
    };
  }

  // ─────────────── ledger confirmation helpers ───────────────

  private async confirmFromLedger(
    bookingId: string,
    userId: string,
    receiptCode: string,
    smsSha256: string,
    parsed: ParsedMpesaSms,
    ledgerTx: {
      id: string;
      shortcode: string;
      amountKes: number;
      payerPhoneMasked: string | null;
      accountRef: string | null;
      claimedBookingId: string | null;
    },
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.confirmFromLedgerTx(tx, {
          bookingId,
          userId,
          receiptCode,
          smsSha256,
          parsed,
          ledgerTx,
        });
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        // Another confirmation path won the race — booking is already confirmed.
        return;
      }
      throw err;
    }
  }

  private async confirmFromLedgerById(
    attempt: {
      id: string;
      bookingId: string;
      userId: string;
      receiptCode: string;
      smsSha256: string;
    },
    ledgerTx: {
      id: string;
      shortcode: string;
      amountKes: number;
      payerPhoneMasked: string | null;
      accountRef: string | null;
      claimedBookingId: string | null;
    },
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.confirmFromLedgerTx(tx, {
          bookingId: attempt.bookingId,
          userId: attempt.userId,
          receiptCode: attempt.receiptCode,
          smsSha256: attempt.smsSha256,
          parsed: {
            receiptCode: attempt.receiptCode,
            amountKes: ledgerTx.amountKes,
            phones: ledgerTx.payerPhoneMasked
              ? [ledgerTx.payerPhoneMasked]
              : [],
            shortcode: ledgerTx.shortcode,
            accountRef: ledgerTx.accountRef,
            destinationKind: null,
          },
          ledgerTx,
        });

        await tx.paymentVerificationAttempt.update({
          where: { id: attempt.id },
          data: { status: 'CONFIRMED' },
        });
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        // Lost race — mark attempt confirmed, booking already confirmed by winner.
        await this.prisma.paymentVerificationAttempt
          .update({
            where: { id: attempt.id },
            data: { status: 'CONFIRMED' },
          })
          .catch(() => undefined);
        return;
      }
      throw err;
    }
  }

  private async confirmFromLedgerTx(
    tx: Prisma.TransactionClient,
    params: {
      bookingId: string;
      userId: string;
      receiptCode: string;
      smsSha256: string;
      parsed: ParsedMpesaSms;
      ledgerTx: {
        id: string;
        shortcode: string;
        amountKes: number;
        payerPhoneMasked: string | null;
        accountRef: string | null;
        claimedBookingId: string | null;
      };
    },
  ): Promise<void> {
    const { bookingId, userId, receiptCode, smsSha256, parsed, ledgerTx } =
      params;
    const now = new Date();

    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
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
                  select: {
                    methodType: true,
                    shortcode: true,
                    accountNumber: true,
                    phoneNumber: true,
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');

    if (ledgerTx.claimedBookingId && ledgerTx.claimedBookingId !== booking.id) {
      await this.logPaymentEvent(tx, {
        bookingId: booking.id,
        ledgerId: ledgerTx.id,
        eventType: 'LEDGER_ALREADY_ALLOCATED',
        actorId: userId,
        source: 'SMS',
        receiptCode,
      });
      throw new ConflictException(
        'This M-Pesa receipt code has already been allocated to another booking.',
      );
    }

    const methods = booking.event.organizer?.paymentMethods ?? [];
    const expectedCodes = methods
      .map((m) => (m.shortcode || m.phoneNumber || '').replace(/\D/g, ''))
      .filter(Boolean);
    const ledgerCode = ledgerTx.shortcode.replace(/\D/g, '');
    if (
      expectedCodes.length &&
      ledgerCode &&
      !expectedCodes.includes(ledgerCode)
    ) {
      const reason = `LEDGER_SHORTCODE_MISMATCH: expected ${expectedCodes.join('/')}, got ${ledgerCode}`;
      await this.createPaymentClaim(tx, {
        bookingId: booking.id,
        userId,
        ledgerTxId: ledgerTx.id,
        receiptCode,
        smsSha256,
        status: PaymentClaimStatus.REJECTED,
        mismatchReason: reason,
      });
      await this.logPaymentEvent(tx, {
        bookingId: booking.id,
        ledgerId: ledgerTx.id,
        eventType: 'LEDGER_SHORTCODE_MISMATCH',
        actorId: userId,
        source: 'SMS',
        receiptCode,
        reason,
      });
      throw new BadRequestException(
        'Ledger M-Pesa payment was sent to a different recipient than this event organizer.',
      );
    }

    if (ledgerTx.amountKes < booking.totalAmountKes) {
      const reason = `LEDGER_AMOUNT_MISMATCH: expected ${booking.totalAmountKes}, got ${ledgerTx.amountKes}`;
      await this.createPaymentClaim(tx, {
        bookingId: booking.id,
        userId,
        ledgerTxId: ledgerTx.id,
        receiptCode,
        smsSha256,
        status: PaymentClaimStatus.REJECTED,
        mismatchReason: reason,
      });
      await this.logPaymentEvent(tx, {
        bookingId: booking.id,
        ledgerId: ledgerTx.id,
        eventType: 'LEDGER_AMOUNT_MISMATCH',
        actorId: userId,
        source: 'SMS',
        receiptCode,
        amountKes: ledgerTx.amountKes,
        reason,
      });
      throw new BadRequestException(
        `Ledger payment (KES ${ledgerTx.amountKes}) is less than booking total (KES ${booking.totalAmountKes}).`,
      );
    }

    await tx.mpesaLedgerTransaction.update({
      where: { id: ledgerTx.id },
      data: {
        claimedBookingId: booking.id,
        status: MpesaLedgerStatus.ALLOCATED,
      },
    });
    await tx.booking.update({
      where: { id: booking.id },
      data: {
        claimedReceiptCode: receiptCode,
        verificationNote: 'Matched M-Pesa ledger transaction.',
      },
    });
    const verifiedClaim = await this.createPaymentClaim(tx, {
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

    await this.logPaymentEvent(tx, {
      bookingId: booking.id,
      claimId: verifiedClaim.id,
      ledgerId: ledgerTx.id,
      eventType: 'LEDGER_MATCHED',
      actorId: userId,
      source: 'SMS',
      receiptCode,
      amountKes: ledgerTx.amountKes,
    });

    await this.confirmBookingPayment(booking.id, tx);

    await this.logPaymentEvent(tx, {
      bookingId: booking.id,
      claimId: verifiedClaim.id,
      eventType: 'BOOKING_CONFIRMED',
      actorId: userId,
      source: 'SMS',
      receiptCode,
    });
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
                {
                  claimedReceiptCode: { contains: search, mode: 'insensitive' },
                },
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
                        {
                          ticketCode: { contains: search, mode: 'insensitive' },
                        },
                        {
                          guestName: { contains: search, mode: 'insensitive' },
                        },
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
          b.status === BookingStatus.PENDING_VERIFICATION ||
          b.status === BookingStatus.PAYMENT_RECEIVED
        ) {
          acc.pendingBookings += 1;
          acc.pendingOccupants += seats;
        }
        acc.checkedInTickets += b.eTickets.filter(
          (t) => t.status === TicketStatus.SCANNED,
        ).length;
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

  async checkInTicket(
    userId: string,
    userRole: string | undefined,
    dto: CheckInTicketDto,
  ) {
    const code = dto.ticketCode?.trim();
    const token = dto.qrToken?.trim();
    if (!code && !token)
      throw new BadRequestException(
        'Provide either ticketCode or qrToken to check in a ticket',
      );

    const ticket = await this.prisma.eTicket.findFirst({
      where: code
        ? { ticketCode: { equals: code, mode: 'insensitive' } }
        : { qrToken: token },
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
            ticketTier: {
              select: {
                id: true,
                name: true,
                isGroupSubgroup: true,
                groupCategory: true,
                occupantsPerUnit: true,
              },
            },
            event: {
              select: {
                id: true,
                title: true,
                organizer: { select: { userId: true } },
              },
            },
          },
        },
      },
    });
    if (!ticket) throw new NotFoundException('E-ticket not found');
    if (dto.eventId && ticket.booking.eventId !== dto.eventId) {
      throw new BadRequestException(
        'This e-ticket belongs to a different event',
      );
    }
    if (
      ticket.booking.event.organizer?.userId !== userId &&
      userRole !== 'ADMIN'
    ) {
      throw new ForbiddenException(
        'You are not authorized to check in tickets for this event',
      );
    }
    if (ticket.booking.status !== BookingStatus.CONFIRMED) {
      throw new BadRequestException(
        `Cannot check in ticket because booking is ${ticket.booking.status}`,
      );
    }
    if (ticket.status === TicketStatus.SCANNED)
      return { alreadyCheckedIn: true, ticket };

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
            ticketTier: {
              select: { id: true, name: true, groupCategory: true },
            },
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

  // ─────────────── confirmation ───────────────

  /**
   * Confirms a booking and issues all e-tickets atomically.
   *
   * Accepts transition from PENDING, PENDING_VERIFICATION, PAYMENT_RECEIVED,
   * EXPIRED, and FAILED. That's intentional: a user with an expired hold
   * (or a booking that hard-failed a previous verification) may still have
   * a valid M-Pesa receipt — confirmation should re-issue their tickets.
   *
   * Idempotent: safe to call from the SMS path, the 60s window, the C2B
   * callback, or a manual reconciliation. If already CONFIRMED, it still
   * re-issues any missing e-tickets.
   */
  async confirmBookingPayment(
    bookingId: string,
    txClient?: Prisma.TransactionClient,
  ) {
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
      if (!booking)
        throw new NotFoundException(
          'Booking not found for payment confirmation',
        );

      const seatsCount = this.getSeatsForBooking(booking);

      if (booking.status === BookingStatus.CONFIRMED) {
        const eTickets = await this.issueTicketsForBooking(
          tx,
          booking,
          booking.eTickets,
        );
        return { ...booking, eTickets };
      }

      // Capacity check for EXPIRED/FAILED confirmations: the seat was
      // released when the hold expired, so it may have been taken. We
      // refuse to confirm if it would push quantitySold past quantityTotal.
      if (
        booking.status === BookingStatus.EXPIRED ||
        booking.status === BookingStatus.FAILED
      ) {
        const tier = await tx.ticketTier.findUnique({
          where: { id: booking.ticketTierId },
          select: { quantityTotal: true, quantitySold: true },
        });
        if (tier && tier.quantitySold + seatsCount > tier.quantityTotal) {
          throw new BadRequestException(
            'This ticket tier sold out while your payment was being verified. Please contact support for a refund.',
          );
        }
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
          booking.status === BookingStatus.PENDING ||
            booking.status === BookingStatus.PENDING_VERIFICATION,
        );
      }

      const eTickets = await this.issueTicketsForBooking(
        tx,
        booking,
        booking.eTickets,
      );
      return {
        ...booking,
        status: BookingStatus.CONFIRMED,
        confirmedAt,
        eTickets,
      };
    };

    const result = txClient
      ? await run(txClient)
      : await this.prisma.$transaction(run);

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

  // ─────────────── audit trail ───────────────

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
    if (!canAccess)
      throw new ForbiddenException('You do not have access to this booking');

    return this.prisma.paymentEvent.findMany({
      where: { bookingId },
      orderBy: { createdAt: 'asc' },
      include: {
        claim: { select: { id: true, status: true, mismatchReason: true } },
        ledger: { select: { id: true, receiptCode: true, status: true } },
      },
    });
  }
}
