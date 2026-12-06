import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";

const TARGETS = ["PROFILE", "MESSAGE", "PHOTO", "VIDEO", "CHAT"] as const;
const CATEGORIES = [
  "FRAUD",
  "INSULTS_THREATS",
  "SPAM",
  "FAKE_ACCOUNT",
  "INAPPROPRIATE_MEDIA",
  "IMPERSONATION",
  "MINOR",
  "HARASSMENT",
  "OTHER",
] as const;
const ACTIONS = [
  "WARNING",
  "TEMPORARY_RESTRICTION",
  "BLOCK",
  "CONTENT_REMOVAL",
  "NO_ACTION",
] as const;

export class CreateReportDto {
  @IsIn(TARGETS as unknown as string[]) targetType!: (typeof TARGETS)[number];
  @IsString() @MaxLength(64) targetId!: string;
  @IsIn(CATEGORIES as unknown as string[])
  category!: (typeof CATEGORIES)[number];
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
}

export class DecideCaseDto {
  @IsIn(ACTIONS as unknown as string[]) action!: (typeof ACTIONS)[number];
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
  @IsOptional() @IsISO8601() expiresAt?: string;
  @IsOptional() @IsInt() @Min(1) @Max(3650) restrictionDays?: number;
}

export class AppealDto {
  @IsString() @MaxLength(4000) text!: string;
}

export class DecideAppealDto {
  @IsBoolean() approve!: boolean;
}
