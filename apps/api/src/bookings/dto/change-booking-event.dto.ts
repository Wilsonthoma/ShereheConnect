import { IsUUID } from 'class-validator';

export class ChangeBookingEventDto {
  @IsUUID()
  eventId: string;

  @IsUUID()
  ticketTierId: string;
}
