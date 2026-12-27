import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';   // ← fixed path
import { RolesGuard } from '../auth/guards/roles.guard';
import { PrismaService } from '../prisma/prisma.service';
import { MarkManualPayoutDto } from './dto/mark-manual-payout.dto';
import { PayoutFilterDto } from './dto/payout-filter.dto';
import { ReconcilePayoutDto } from './dto/reconcile-payout.dto';
import { SetPayoutSettingDto } from './dto/set-payout-setting.dto';
import { UpdatePayoutMethodDto } from './dto/update-payout-method.dto';
import { PayoutService } from './payouts.service';           // ← fixed: PayoutService (singular)

interface AuthenticatedRequest {
  user: { id: string };
}

@Controller()
export class PayoutsController {
  constructor(
    private readonly payouts: PayoutService,      // ← fixed name
    private readonly prisma: PrismaService,
  ) {}

  private async organizerId(userId: string): Promise<string> {
    const profile = await this.prisma.organizerProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!profile) throw new NotFoundException('Organizer profile not found.');
    return profile.id;
  }

  @UseGuards(JwtAuthGuard)
  @Get('payouts/me')
  async listMine(
    @Req() req: AuthenticatedRequest,
    @Query() filter: PayoutFilterDto,
  ) {
    return this.payouts.listForOrganizer(
      await this.organizerId(req.user.id),
      filter,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('payouts/me/summary')
  async summary(@Req() req: AuthenticatedRequest) {
    return this.payouts.getPendingSettlementSummary(
      await this.organizerId(req.user.id),
    );
  }

  @UseGuards(JwtAuthGuard)
  @Get('payouts/:id')
  async detail(@Req() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.payouts.getPayoutDetail(
      id,
      await this.organizerId(req.user.id),
    );
  }

  @UseGuards(JwtAuthGuard)
  @Patch('payouts/me/payment-method')
  async updatePaymentMethod(
    @Req() req: AuthenticatedRequest,
    @Body() body: UpdatePayoutMethodDto,
  ) {
    return this.payouts.updatePayoutMethod(
      await this.organizerId(req.user.id),
      body.paymentMethodId,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Get('admin/payouts')
  adminList(@Query() filter: PayoutFilterDto) {
    return this.payouts.listAllForAdmin(filter);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('admin/payouts/run')
  runAll() {
    return this.payouts.runMonthlyPayout();
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('admin/payouts/:id/retry')
  retry(@Param('id') id: string) {
    return this.payouts.retryPayout(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('admin/payouts/:id/mark-manual-paid')
  markManualPaid(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: MarkManualPayoutDto,
  ) {
    return this.payouts.markManualPaid(req.user.id, id, body.reference);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('admin/payouts/:id/confirm-paid')
  confirmPaid(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: ReconcilePayoutDto,
  ) {
    return this.payouts.confirmPayoutPaid(req.user.id, id, body.reference);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('admin/payouts/:id/confirm-not-paid')
  confirmNotPaid(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: ReconcilePayoutDto,
  ) {
    return this.payouts.confirmPayoutNotPaid(req.user.id, id, body.reference);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('admin/settings')
  setSetting(@Body() body: SetPayoutSettingDto) {
    return this.payouts.setSetting(body.key, body.value);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Get('admin/settings')
  settings() {
    return this.payouts.listSettings();
  }

  @Post('payments/b2c/callback/:callbackSecret')
  @HttpCode(HttpStatus.OK)
  b2cCallback(
    @Param('callbackSecret') callbackSecret: string,
    @Body() payload: unknown,
  ) {
    return this.payouts.handleB2cCallback(payload, callbackSecret);
  }

  @Post('payments/b2c/timeout/:callbackSecret')
  @HttpCode(HttpStatus.OK)
  b2cTimeout(
    @Param('callbackSecret') callbackSecret: string,
    @Body() payload: unknown,
  ) {
    return this.payouts.handleB2cTimeout(payload, callbackSecret);
  }
}