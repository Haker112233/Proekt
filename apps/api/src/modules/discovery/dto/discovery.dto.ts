import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { GenderPreference, GoalCode } from "@prisma/client";
import { IsCityName } from "../../profiles/dto/validators";

export class DiscoveryQueryDto {
  /** Сколько карточек вернуть (по умолчанию 20, максимум 50). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  /** Курсор подгрузки: id последней карточки предыдущей страницы (стабильный порядок). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;

  @IsOptional()
  @IsEnum(GenderPreference)
  gender?: GenderPreference;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(18)
  @Max(99)
  minAge?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(18)
  @Max(99)
  maxAge?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  maxDistanceKm?: number;

  @IsOptional()
  @IsCityName()
  city?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  interests?: string[];

  @IsOptional()
  @IsArray()
  @IsEnum(GoalCode, { each: true })
  goals?: GoalCode[];

  // @Type(() => Boolean) превращает строку 'false' в true — поэтому только настоящие boolean
  // (клиент шлёт JSON true/false; query-строки конвертируются явно в сервисе).
  @IsOptional()
  @IsBoolean()
  onlineOnly?: boolean;

  @IsOptional()
  @IsBoolean()
  verifiedOnly?: boolean;

  @IsOptional()
  @IsBoolean()
  hasPhotoOnly?: boolean;
}

export class SkipDto {
  @IsString()
  targetProfileId!: string;
}

export class TrackViewDto {
  @IsString()
  profileId!: string;

  @IsOptional()
  @IsEnum(["DISCOVERY", "SEARCH", "PROFILE_OPEN", "FAVORITES"])
  source?: "DISCOVERY" | "SEARCH" | "PROFILE_OPEN" | "FAVORITES";
}
