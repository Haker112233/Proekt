import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Gender, GenderPreference, GoalCode, MaritalStatus } from '@prisma/client';
import { IsCityName, IsIsoCountry } from './validators';

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  displayName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  bio?: string;

  @IsOptional()
  @IsInt()
  @Min(120)
  @Max(230)
  heightCm?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  education?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  work?: string | null;

  @IsOptional()
  @IsEnum(MaritalStatus)
  maritalStatus?: MaritalStatus | null;

  @IsOptional()
  @IsCityName()
  cityName?: string | null;

  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  interestCodes?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsEnum(GoalCode, { each: true })
  goals?: GoalCode[];
}

export class UpdateLocationDto {
  /** Координаты передаются только при наличии разрешения геолокации у клиента; точность не логируем. */
  @Type(() => Number)
  @Min(-90)
  @Max(90)
  latitude!: number;

  @Type(() => Number)
  @Min(-180)
  @Max(180)
  longitude!: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  @IsIsoCountry()
  countryCode?: string;
}

export class UpdatePreferencesDto {
  @IsOptional()
  @IsEnum(GenderPreference)
  lookingForGender?: GenderPreference;

  @IsOptional()
  @IsInt()
  @Min(18)
  @Max(99)
  minAge?: number | null;

  @IsOptional()
  @IsInt()
  @Min(18)
  @Max(99)
  maxAge?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  maxDistanceKm?: number | null;

  @IsOptional()
  @IsCityName()
  cityNormalized?: string | null;

  @IsOptional()
  @IsBoolean()
  onlineOnly?: boolean;

  @IsOptional()
  @IsBoolean()
  verifiedOnly?: boolean;

  @IsOptional()
  @IsBoolean()
  hasPhotoOnly?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsString({ each: true })
  interestCodes?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsEnum(GoalCode, { each: true })
  goals?: GoalCode[];
}

export class ReorderMediaDto {
  /** Новый порядок: список id фото (и видео) в нужном порядке. */
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  ids!: string[];
}

export class SetMainPhotoDto {
  @IsString()
  photoId!: string;
}

export class PublishProfileDto {
  @IsBoolean()
  termsAccepted!: boolean;

  @IsBoolean()
  privacyPolicyAccepted!: boolean;

  @IsBoolean()
  pdConsentAccepted!: boolean;

  @IsOptional()
  @IsBoolean()
  communityRulesAccepted?: boolean;
}

export class RegistryQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  query?: string;
}
