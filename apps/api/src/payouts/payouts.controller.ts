import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { PayoutsService, type PayoutStatus } from './payouts.service';
import {
  ConfirmPayoutReferenceDto,
  CreatePayoutRequestDto,
  PayoutReferenceDto,
  RejectPayoutDto,
} from './dto/payout-request.dto';

interface AuthenticatedRequest {
  user: {
    sub?: string;
    id?: string;
    role: string;
  };
}

function extractUserId(req: AuthenticatedRequest): string {
  return String(req.user.sub ?? req.user.id ?? '');
}

@Controller('payouts')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PayoutsController {
  constructor(private readonly payoutsService: PayoutsService) {}

  // ─────────────── Organizer endpoints ───────────────

  @Get('me')
  listMyPayouts(
    @Req() req: AuthenticatedRequest,
    @Query('status') status?: PayoutStatus,
    @Query('skip', new ParseIntPipe({ optional: true })) skip?: number,
    @Query('take', new ParseIntPipe({ optional: true })) take?: number,
  ) {
    return this.payoutsService.listMyPayouts(extractUserId(req), {
      status,
      skip,
      take,
    });
  }

  @Get('me/summary')
  getMySummary(@Req() req: AuthenticatedRequest) {
    return this.payoutsService.getMySummary(extractUserId(req));
  }

  @Post('requests')
  requestPayout(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreatePayoutRequestDto,
  ) {
    return this.payoutsService.requestPayout(extractUserId(req), body?.notes);
  }

  @Get(':id')
  getPayoutDetail(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.payoutsService.getPayoutDetail(
      extractUserId(req),
      req.user.role,
      id,
    );
  }

  // ─────────────── Admin request approval & disbursement ───────────────

  @Post(':id/approve-and-send')
  @Roles('ADMIN')
  approveAndSend(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.payoutsService.approveAndSend(id, extractUserId(req));
  }

  @Post(':id/reject')
  @Roles('ADMIN')
  rejectPayout(@Param('id') id: string, @Body() body: RejectPayoutDto) {
    return this.payoutsService.rejectPayout(id, body?.reason);
  }
}

@Controller('admin/payouts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminPayoutsController {
  constructor(private readonly payoutsService: PayoutsService) {}

  @Get()
  listAllPayouts(
    @Query('status') status?: PayoutStatus,
    @Query('organizerId') organizerId?: string,
    @Query('skip', new ParseIntPipe({ optional: true })) skip?: number,
    @Query('take', new ParseIntPipe({ optional: true })) take?: number,
  ) {
    return this.payoutsService.listAllPayouts({
      status,
      organizerId,
      skip,
      take,
    });
  }

  @Post(':id/retry')
  retryPayout(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.payoutsService.retryPayout(id, extractUserId(req));
  }

  @Post(':id/mark-manual-paid')
  markManualPaid(
    @Param('id') id: string,
    @Body() body: PayoutReferenceDto,
  ) {
    return this.payoutsService.markManualPaid(id, body?.reference);
  }

  @Post(':id/confirm-paid')
  confirmPaid(
    @Param('id') id: string,
    @Body() body: ConfirmPayoutReferenceDto,
  ) {
    return this.payoutsService.confirmPaid(id, body.reference);
  }

  @Post(':id/confirm-not-paid')
  confirmNotPaid(
    @Param('id') id: string,
    @Body() body: ConfirmPayoutReferenceDto,
  ) {
    return this.payoutsService.confirmNotPaid(id, body.reference);
  }
}