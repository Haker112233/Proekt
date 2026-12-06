import { IsBoolean, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

export class RequestPhoneCodeDto {
  @IsString()
  @MaxLength(32)
  phone!: string;

  /** Для какой цели код: регистрация, привязка номера или вход. */
  @IsOptional()
  @IsString()
  @Matches(/^(REGISTRATION|PHONE_LINKING|LOGIN)$/)
  purpose?: 'REGISTRATION' | 'PHONE_LINKING' | 'LOGIN';
}

export class VerifyPhoneCodeDto extends RequestPhoneCodeDto {
  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/)
  code!: string;

  /** Явное подтверждение согласия с документами при регистрации (Этап 3). */
  @IsOptional()
  @IsBoolean()
  acceptDocuments?: boolean;
}
