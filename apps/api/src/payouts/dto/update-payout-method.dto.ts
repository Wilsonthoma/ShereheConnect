// src/payouts/dto/update-payout-method.dto.ts
import { IsUUID, ValidateIf } from 'class-validator';

export class UpdatePayoutMethodDto {
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  paymentMethodId!: string | null;
}