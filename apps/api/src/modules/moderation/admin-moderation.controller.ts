import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Public } from "../../common/decorators/auth.decorators";
import { CurrentStaff } from "../../common/decorators/staff-current.decorator";
import {
  StaffRoles,
  StaffUserCtx,
} from "../../common/decorators/staff.decorators";
import { StaffAuthGuard } from "../../common/guards/staff-auth.guard";
import { DecideAppealDto, DecideCaseDto } from "./dto/moderation.dto";
import { ModerationService } from "./moderation.service";

/**
 * Админ-маршруты модерации. Доступ только по токену персонала (StaffAuthGuard),
 * а не по пользовательскому токену. Каждое решение пишется в AuditLog.
 */
@ApiTags("admin")
@ApiBearerAuth()
@Public() // глобальный пользовательский guard обходится, вместо него StaffAuthGuard
@UseGuards(StaffAuthGuard)
@Controller("admin/moderation")
export class AdminModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Get("queue")
  @StaffRoles("SUPPORT")
  @ApiOperation({ summary: "Очередь модерации (SUPPORT и выше — чтение)" })
  queue(
    @Query("status") status?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.moderation.queue({
      status,
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get("cases/:id")
  @StaffRoles("SUPPORT")
  @ApiOperation({ summary: "Обращение с историей действий и апелляций" })
  getCase(@Param("id") id: string) {
    return this.moderation.getCase(id);
  }

  @Post("cases/:id/assign")
  @StaffRoles("MODERATOR")
  @HttpCode(201)
  @ApiOperation({
    summary: "Взять обращение в работу (устанавливает assignee)",
  })
  assign(@CurrentStaff() staff: StaffUserCtx, @Param("id") id: string) {
    return this.moderation.assign(staff.staffUserId, id);
  }

  @Post("cases/:id/decide")
  @StaffRoles("MODERATOR")
  @HttpCode(201)
  @ApiOperation({
    summary: "Решение по обращению (BLOCK/CONTENT_REMOVAL — только ADMIN)",
  })
  decide(
    @CurrentStaff() staff: StaffUserCtx,
    @Param("id") id: string,
    @Body() dto: DecideCaseDto,
  ) {
    return this.moderation.decide(
      staff.staffUserId,
      staff.role,
      id,
      dto as any,
    );
  }

  @Get("appeals")
  @StaffRoles("SUPPORT")
  @ApiOperation({ summary: "Апелляции" })
  appeals(@Query("status") status?: string) {
    return this.moderation.appeals(status);
  }

  @Post("appeals/:id/decide")
  @StaffRoles("ADMIN")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Решение по апелляции (только ADMIN/SUPER_ADMIN); одобрение снимает блокировку",
  })
  decideAppeal(
    @CurrentStaff() staff: StaffUserCtx,
    @Param("id") id: string,
    @Body() dto: DecideAppealDto,
  ) {
    return this.moderation.decideAppeal(
      staff.staffUserId,
      staff.role,
      id,
      dto.approve,
    );
  }

  @Get("stats")
  @StaffRoles("ANALYST")
  @ApiOperation({ summary: "Сводка модерации" })
  stats() {
    return this.moderation.stats();
  }

  @Get("audit-log")
  @StaffRoles("ANALYST")
  @ApiOperation({ summary: "Аудит действий (без ПДн)" })
  audit(@Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    return this.moderation.auditLog(limit ? Number(limit) : undefined, cursor);
  }
}
