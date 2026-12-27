// src/payouts/dto/mark-manual-payout.dto.ts
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class MarkManualPayoutDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reference!: string;
}