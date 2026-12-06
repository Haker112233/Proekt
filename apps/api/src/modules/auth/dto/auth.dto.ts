import { Type } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';

export class DeviceInfoDto {
  /** Идентификатор устройства с клиента; на сервере хешируется. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  deviceIdentifier?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  deviceName?: string;

  @IsOptional()
  @IsString()
  platform?: 'IOS_APNS' | 'ANDROID_FCM';
}

export class RegisterEmailDto {
  @IsString()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @IsString()
  @MaxLength(32)
  phone!: string;

  @IsString()
  phoneCode!: string;

  /** ISO-дата рождения YYYY-MM-DD; 18+ проверяется на сервере. */
  @IsString()
  birthDate!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeviceInfoDto)
  device?: DeviceInfoDto;
}

export class LoginEmailDto {
  @IsString()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MaxLength(128)
  password!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeviceInfoDto)
  device?: DeviceInfoDto;
}

export class LoginPhoneDto {
  @IsString()
  @MaxLength(32)
  phone!: string;

  @IsString()
  code!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeviceInfoDto)
  device?: DeviceInfoDto;
}

export class SocialLoginDto {
  @IsString()
  provider!: string;

  @IsString()
  idToken!: string;

  /** Телефон и код — обязательны, пока номер не подтверждён (правило ТЗ). */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @IsOptional()
  @IsString()
  phoneCode?: string;

  @IsOptional()
  @IsString()
  birthDate?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => DeviceInfoDto)
  device?: DeviceInfoDto;
}

export class RefreshDto {
  @IsString()
  refreshToken!: string;
}
