import { IsOptional, IsString, Matches } from 'class-validator';

export class UpdatePayoutPhoneDto {
  @IsString()
  @Matches(/^254\d{9}$/, { message: 'phone must be in format 2547XXXXXXXX' })
  phone: string;
}
