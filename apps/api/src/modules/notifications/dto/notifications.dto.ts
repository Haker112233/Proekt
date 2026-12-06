import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";

export class UpdateNotificationPrefsDto {
  @IsOptional() @IsBoolean() newLikeEnabled?: boolean;
  @IsOptional() @IsBoolean() matchEnabled?: boolean;
  @IsOptional() @IsBoolean() newMessageEnabled?: boolean;
  @IsOptional() @IsBoolean() verificationEnabled?: boolean;
  @IsOptional() @IsBoolean() systemEnabled?: boolean;
  @IsOptional() @IsBoolean() doNotDisturbEnabled?: boolean;
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  doNotDisturbStart?: string;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) doNotDisturbEnd?: string;
  @IsOptional() @IsString() @MaxLength(64) timezone?: string;
}

export class RegisterDeviceDto {
  @IsIn(["IOS_APNS", "ANDROID_FCM"]) platform!: "IOS_APNS" | "ANDROID_FCM";
  @IsString() @Matches(/^[a-f0-9]{32,128}$/i) deviceIdentifierHash!: string;
  @IsOptional() @IsString() @MaxLength(120) deviceName?: string;
  @IsOptional() @IsString() @MaxLength(4096) pushToken?: string;
  @IsOptional() @IsBoolean() isPrimary?: boolean;
}
