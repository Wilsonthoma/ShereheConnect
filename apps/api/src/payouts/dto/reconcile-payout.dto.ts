// src/payouts/dto/reconcile-payout.dto.ts
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ReconcilePayoutDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reference!: string;
}