import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { BookingsService } from './bookings.service';
import { CreateBookingDto } from './dto/create-booking.dto';
import { BookingFilterDto } from './dto/booking-filter.dto';
import { CancelBookingDto } from './dto/cancel-booking.dto';
import { CheckInTicketDto } from './dto/check-in-ticket.dto';
import { ChangeBookingEventDto } from './dto/change-booking-event.dto';
import { VerifyMpesaDto } from './dto/verify-mpesa.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { TicketStkPaymentService } from '../payments/ticket-stk-payment.service';
import { InitiateTicketStkDto } from '../payments/dto/initiate-ticket-stk.dto';

@Controller('bookings')
@UseGuards(JwtAuthGuard)
export class BookingsController {
  constructor(
    private readonly bookingsService: BookingsService,
    private readonly ticketStkPayments: TicketStkPaymentService,
  ) {}

  @Post()
  createBooking(@CurrentUser() user: any, @Body() dto: CreateBookingDto) {
    return this.bookingsService.createBooking(user.id, dto);
  }

  @Get('my')
  listMyBookings(@CurrentUser() user: any, @Query() filter: BookingFilterDto) {
    return this.bookingsService.listMyBookings(user.id, filter);
  }

  @Get('promo-balance')
  getPromoBalance(@CurrentUser() user: any) {
    return this.bookingsService.getPromoBalance(user.id);
  }

  @Get('event/:eventId')
  @UseGuards(RolesGuard)
  @Roles('ORGANIZER', 'ADMIN')
  listEventBookings(
    @CurrentUser() user: any,
    @Param('eventId') eventId: string,
    @Query() filter: BookingFilterDto,
  ) {
    return this.bookingsService.listEventBookingsForOrganizer(
      eventId,
      user.id,
      user.role,
      filter,
    );
  }

  @Post('tickets/check-in')
  @UseGuards(RolesGuard)
  @Roles('ORGANIZER', 'ADMIN')
  checkInTicket(@CurrentUser() user: any, @Body() dto: CheckInTicketDto) {
    return this.bookingsService.checkInTicket(user.id, user.role, dto);
  }

  /**
   * Poll endpoint for the 60-second bounded verification window.
   * MUST be declared before `@Get(':id')` — otherwise `:id/verify-payment/:attemptId`
   * would be captured by `:id`.
   */
  @Get(':id/verify-payment/:attemptId')
  getVerificationAttempt(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Param('attemptId') attemptId: string,
  ) {
    return this.bookingsService.getVerificationAttempt(id, attemptId, user.id);
  }

  /**
   * Start a verification attempt. Instant validation errors (bad SMS,
   * wrong destination, short amount, receipt claimed elsewhere) throw
   * 400/409 synchronously. If the ledger row exists → returns CONFIRMED
   * and the booking is already ticket-issued. Otherwise returns PENDING
   * with a 60s window and a pollUrl.
   */
  @Post(':id/verify-sms')
  verifyPaymentBySms(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: VerifyMpesaDto,
  ) {
    return this.bookingsService.verifyPaymentBySms(id, user.id, dto.smsText);
  }

  /**
   * Chronological payment event log. MUST be before `@Get(':id')`.
   */
  @Get(':id/events')
  getBookingPaymentEvents(@CurrentUser() user: any, @Param('id') id: string) {
    return this.bookingsService.getBookingPaymentEvents(id, user.id, user.role);
  }

  @Get(':id/payment-info')
  getBookingPaymentInfo(@CurrentUser() user: any, @Param('id') id: string) {
    return this.bookingsService.getBookingPaymentInfo(id, user.id, user.role);
  }

  @Post(':id/change-event/preview')
  previewBookingChange(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: ChangeBookingEventDto,
  ) {
    return this.bookingsService.previewBookingChange(user.id, id, dto);
  }

  @Post(':id/change-event')
  changeBookingEvent(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: ChangeBookingEventDto,
  ) {
    return this.bookingsService.changeBookingEvent(user.id, id, dto);
  }

  @Post(':id/stk-push')
  initiateTicketStkPush(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: InitiateTicketStkDto,
  ) {
    return this.ticketStkPayments.initiate(user.id, id, dto.phoneNumber);
  }

  @Get(':id/stk-status')
  getTicketStkStatus(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Query('checkoutRequestId') checkoutRequestId: string,
  ) {
    if (!checkoutRequestId?.trim()) {
      throw new BadRequestException('checkoutRequestId is required.');
    }
    return this.ticketStkPayments.getStatus(user.id, id, checkoutRequestId);
  }

  @Get(':id')
  getBookingById(@CurrentUser() user: any, @Param('id') id: string) {
    return this.bookingsService.getBookingById(id, user.id, user.role);
  }

  @Patch(':id/cancel')
  cancelBooking(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookingsService.cancelBooking(id, user.id, dto);
  }
}
