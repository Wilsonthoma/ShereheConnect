import { IsOptional, IsString, MaxLength } from 'class-validator';

export class MarkManualPayoutDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  reference?: string;
}
