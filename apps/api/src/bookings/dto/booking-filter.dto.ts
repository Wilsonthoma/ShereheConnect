import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { BookingStatus } from '@prisma/client';

export class BookingFilterDto {
  @IsOptional()
  @IsEnum(BookingStatus)
  status?: BookingStatus;

  @IsOptional()
  @IsUUID()
  eventId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}