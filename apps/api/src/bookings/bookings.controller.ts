import {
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
import { VerifyMpesaDto } from './dto/verify-mpesa.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@Controller('bookings')
@UseGuards(JwtAuthGuard)
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Post()
  createBooking(@CurrentUser() user: any, @Body() dto: CreateBookingDto) {
    return this.bookingsService.createBooking(user.id, dto);
  }

  @Get('my')
  listMyBookings(
    @CurrentUser() user: any,
    @Query() filter: BookingFilterDto,
  ) {
    return this.bookingsService.listMyBookings(user.id, filter);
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
   * Fix 8 — chronological payment event log for a booking.
   * MUST be declared before the `@Get(':id')` route below, otherwise
   * `:id/events` would be captured by `:id` with id = "abc/events".
   */
  @Get(':id/events')
  getBookingPaymentEvents(
    @CurrentUser() user: any,
    @Param('id') id: string,
  ) {
    return this.bookingsService.getBookingPaymentEvents(
      id,
      user.id,
      user.role,
    );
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

  @Post(':id/verify-sms')
  verifyPaymentBySms(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: VerifyMpesaDto,
  ) {
    return this.bookingsService.verifyPaymentBySms(id, user.id, dto.smsText);
  }
}