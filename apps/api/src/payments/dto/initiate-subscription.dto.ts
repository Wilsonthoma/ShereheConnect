import { IsString, Matches, IsNotEmpty } from 'class-validator';

export class InitiateSubscriptionDto {
  @IsString()
  @IsNotEmpty()
  planCode: string;

  @IsString()
  @Matches(/^(?:\+?254|0)(?:7|1)\d{8}$/, {
    message:
      'Provide a valid Kenyan M-Pesa phone number (e.g., 0712345678 or 254712345678).',
  })
  phoneNumber: string;
}