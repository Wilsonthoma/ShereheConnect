import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class SetPayoutSettingDto {
  @IsString()
  @IsNotEmpty()
  key: string;

  @IsString()
  @Matches(/^\d+$/)
  value: string;
}
