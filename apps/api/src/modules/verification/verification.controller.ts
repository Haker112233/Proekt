import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { IsBoolean, IsOptional, IsString, MaxLength } from "class-validator";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import {
  Public,
  RequiresPhoneVerified,
} from "../../common/decorators/auth.decorators";
import { StaffAuthGuard } from "../../common/guards/staff-auth.guard";
import {
  StaffRoles,
  StaffUserCtx,
} from "../../common/decorators/staff.decorators";
import { CurrentStaff } from "../../common/decorators/staff-current.decorator";
import { ErrorCodes } from "../../common/errors/app-error";
import { RateLimit } from "../../common/rate-limit/rate-limit.guard";
import { VerificationService } from "./verification.service";

const MAX_SELFIE_BYTES = 10 * 1024 * 1024;

class DecideVerificationDto {
  @IsBoolean()
  approve!: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Пользовательские маршруты верификации (значок «проверен», ручная проверка модератором). */
@ApiTags("verification")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller("verification")
export class VerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Get("me")
  @ApiOperation({ summary: "Статус верификации и политика хранения селфи" })
  status(@CurrentUser() auth: AuthUser) {
    return this.verification.status(auth.userId);
  }

  @Post("requests")
  @HttpCode(201)
  @RateLimit({ name: "verification.submit", limit: 3, windowSec: 86400 })
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_SELFIE_BYTES } }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiOperation({
    summary: "Отправить селфи для проверки (JPEG/PNG/WEBP, до 10 МБ)",
  })
  submit(
    @CurrentUser() auth: AuthUser,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string },
  ) {
    if (!file)
      throw new ForbiddenException({
        error: ErrorCodes.VALIDATION,
        message: "Файл не передан (поле file)",
      });
    return this.verification.submit(auth.userId, {
      buffer: file.buffer,
      declaredMime: file.mimetype,
    });
  }

  @Delete("requests")
  @HttpCode(200)
  @ApiOperation({ summary: "Отозвать заявку до решения" })
  withdraw(@CurrentUser() auth: AuthUser) {
    return this.verification.withdraw(auth.userId);
  }
}

/** Очередь верификации для сотрудников. */
@ApiTags("admin-verification")
@ApiBearerAuth()
@Public() // глобальный пользовательский guard обходится, вместо него StaffAuthGuard
@UseGuards(StaffAuthGuard)
@Controller("admin/verifications")
export class AdminVerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Get()
  @StaffRoles("SUPPORT", "ANALYST", "MODERATOR", "ADMIN", "SUPER_ADMIN")
  @ApiOperation({ summary: "Очередь заявок на верификацию" })
  queue() {
    return this.verification.queue();
  }

  @Get(":id/selfie")
  @StaffRoles("MODERATOR", "ADMIN", "SUPER_ADMIN")
  @ApiOperation({ summary: "Селфи заявки (просмотр только модерацией)" })
  async selfie(@Param("id") id: string, @Res() res: Response) {
    const buffer = await this.verification.selfie(id);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "image/jpeg");
    res.send(buffer);
  }

  @Post(":id/decide")
  @HttpCode(200)
  @StaffRoles("MODERATOR", "ADMIN", "SUPER_ADMIN")
  @ApiOperation({
    summary: "Решение по заявке: approve | reject",
    description: "Селфи удаляется после решения",
  })
  decide(
    @CurrentStaff() staff: StaffUserCtx,
    @Param("id") id: string,
    @Body() dto: DecideVerificationDto,
  ) {
    return this.verification.decide(
      staff.staffUserId,
      id,
      dto.approve,
      dto.note,
    );
  }
}
