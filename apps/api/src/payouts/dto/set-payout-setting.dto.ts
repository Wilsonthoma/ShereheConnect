// src/payouts/dto/set-payout-setting.dto.ts
import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class SetPayoutSettingDto {
  @IsString()
  @IsNotEmpty()
  key!: string;

  @IsString()
  @Matches(/^(?:\d+|true|false)$/)
  value!: string;
}