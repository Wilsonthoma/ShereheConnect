import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreatePayoutRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class RejectPayoutDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PayoutReferenceDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reference?: string;
}

export class ConfirmPayoutReferenceDto {
  @IsString()
  @MaxLength(120)
  reference!: string;
}