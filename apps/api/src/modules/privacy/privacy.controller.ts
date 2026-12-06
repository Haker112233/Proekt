import { Body, Controller, Get, HttpCode, Patch, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsOptional } from "class-validator";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { PrivacyService } from "./privacy.service";
import { RateLimit } from "../../common/rate-limit/rate-limit.guard";

class UpdatePrivacyDto {
  @IsOptional()
  @IsBoolean()
  showOnline?: boolean;

  @IsOptional()
  @IsBoolean()
  showDistance?: boolean;

  @IsOptional()
  @IsBoolean()
  acceptIntroMessages?: boolean;

  @IsOptional()
  @IsBoolean()
  introFromVerifiedOnly?: boolean;

  @IsOptional()
  @IsIn(["PUBLIC", "HIDDEN"])
  visibility?: "PUBLIC" | "HIDDEN";
}

/** Настройки приватности и экспорт моих данных (право субъекта ПДн). */
@ApiTags("privacy")
@ApiBearerAuth()
@Controller("privacy")
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get("settings")
  @ApiOperation({ summary: "Мои настройки приватности" })
  settings(@CurrentUser() auth: AuthUser) {
    return this.privacy.getSettings(auth.userId);
  }

  @Patch("settings")
  @ApiOperation({
    summary:
      "Изменить настройки приватности (онлайн, расстояние, вступительные, видимость)",
  })
  update(@CurrentUser() auth: AuthUser, @Body() dto: UpdatePrivacyDto) {
    return this.privacy.updateSettings(auth.userId, dto);
  }

  @Post("export")
  @HttpCode(200)
  @RateLimit({ name: "privacy.export", limit: 3, windowSec: 86400 })
  @ApiOperation({
    summary: "Экспорт моих данных (JSON; без паролей, токенов и чужих ПДн)",
  })
  export(@CurrentUser() auth: AuthUser) {
    return this.privacy.exportData(auth.userId);
  }
}
