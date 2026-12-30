import { IsInt, IsNotEmpty, IsString, IsUUID, Max, Min } from 'class-validator';

export class GrantSubscriptionDto {
  @IsUUID()
  organizerUserId: string;

  @IsString()
  @IsNotEmpty()
  planCode: string;

  @IsInt()
  @Min(1)
  @Max(36)
  months: number;
}
