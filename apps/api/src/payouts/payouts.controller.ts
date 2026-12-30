import { Body, Controller, Get, Headers, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { PayoutService } from './payouts.service';
import { UpdatePayoutPhoneDto } from './dto/update-payout-phone.dto';
import { PayoutFilterDto } from './dto/payout-filter.dto';

@Controller()
export class PayoutsController {
  constructor(
    private readonly payouts: PayoutService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private verifySecret(header?: string, queryToken?: string) {
    const expected = this.config.get<string>('MPESA_CALLBACK_SECRET')?.trim();
    if (!expected) return;
    const candidate = (header || queryToken || '').trim();
    if (!candidate) throw new UnauthorizedException('Missing callback authentication token');
    const a = Buffer.from(candidate);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException('Invalid callback authentication token');
  }

  private async organizerId(userId: string) {
    const profile = await this.prisma.organizerProfile.findUnique({ where: { userId } });
    if (!profile) throw new UnauthorizedException('Organizer profile not found');
    return profile.id;
  }

  @UseGuards(JwtAuthGuard)
  @Get('payouts/me')
  listMine(@Req() req: any, @Query() filter: PayoutFilterDto) {
    return this.organizerId(req.user.id).then((id) => this.payouts.listForOrganizer(id, filter));
  }

  @UseGuards(JwtAuthGuard)
  @Get('payouts/me/summary')
  summary(@Req() req: any) {
    return this.organizerId(req.user.id).then((id) => this.payouts.getPendingSettlementSummary(id));
  }

  @UseGuards(JwtAuthGuard)
  @Get('payouts/:id')
  detail(@Req() req: any, @Param('id') id: string) {
    return this.organizerId(req.user.id).then((organizerId) => this.payouts.getPayoutDetail(id, organizerId));
  }

  @UseGuards(JwtAuthGuard)
  @Patch('payouts/me/phone')
  updatePhone(@Req() req: any, @Body() body: UpdatePayoutPhoneDto) {
    return this.organizerId(req.user.id).then((id) => this.payouts.updatePayoutPhone(id, body.phone));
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
    return this.payouts.runDailyPayout();
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('admin/payouts/:id/retry')
  retry(@Param('id') id: string) {
    return this.payouts.retryPayout(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('admin/settings')
  setSetting(@Body() body: { key: string; value: string }) {
    return this.payouts.setSetting(body.key, body.value);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Get('admin/settings')
  settings() {
    return this.payouts.listSettings();
  }

  @Post('payments/b2c/callback')
  b2cCallback(@Headers('x-mpesa-callback-secret') secret?: string, @Query('token') token?: string, @Body() body?: unknown) {
    this.verifySecret(secret, token);
    return this.payouts.handleB2cCallback(body);
  }

  @Post('payments/b2c/timeout')
  b2cTimeout(@Headers('x-mpesa-callback-secret') secret?: string, @Query('token') token?: string, @Body() body?: unknown) {
    this.verifySecret(secret, token);
    return this.payouts.handleB2cTimeout(body);
  }
}
