import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { AppealDto, CreateReportDto } from "./dto/moderation.dto";
import { ModerationService } from "./moderation.service";
import { RateLimit } from "../../common/rate-limit/rate-limit.guard";

/** Пользовательские маршруты жалоб и апелляций. */
@ApiTags("reports")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller()
export class ReportsController {
  constructor(private readonly moderation: ModerationService) {}

  @RateLimit({ name: "reports.create", limit: 10, windowSec: 600 })
  @Post("reports")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Пожаловаться на профиль/сообщение/фото/видео/чат (одна активная жалоба на цель)",
  })
  create(@CurrentUser() auth: AuthUser, @Body() dto: CreateReportDto) {
    return this.moderation.createReport(auth.userId, dto as any);
  }

  @Get("reports/mine")
  @ApiOperation({ summary: "Мои жалобы и их статусы" })
  mine(@CurrentUser() auth: AuthUser) {
    return this.moderation.myReports(auth.userId);
  }

  @Post("moderation/cases/:caseId/appeals")
  @HttpCode(201)
  @ApiOperation({ summary: "Подать апелляцию на решение модерации" })
  appeal(
    @CurrentUser() auth: AuthUser,
    @Param("caseId") caseId: string,
    @Body() dto: AppealDto,
  ) {
    return this.moderation.createAppeal(auth.userId, caseId, dto.text);
  }
}
