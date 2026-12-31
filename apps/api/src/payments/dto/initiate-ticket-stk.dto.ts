import { IsString, Matches } from 'class-validator';

export class InitiateTicketStkDto {
  @IsString()
  @Matches(/^(?:\+?254|0)(?:7|1)\d{8}$/, {
    message: 'Provide a valid Kenyan M-Pesa phone number.',
  })
  phoneNumber: string;
}