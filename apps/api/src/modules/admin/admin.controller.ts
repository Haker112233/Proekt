import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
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
import { AdminService } from "./admin.service";

/**
 * Админ-панель (Этап 11). Токен персонала обязателен на всех маршрутах,
 * кроме публичного safe-конфига для клиентов.
 */
@ApiTags("admin")
@ApiBearerAuth()
@Public()
@UseGuards(StaffAuthGuard)
@Controller("admin")
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get("users")
  @StaffRoles("SUPPORT")
  @ApiOperation({ summary: "Поиск пользователей (e-mail/телефон маскируются)" })
  users(@Query("q") q = "", @Query("limit") limit?: string) {
    return this.admin.searchUsers(q, limit ? Number(limit) : undefined);
  }

  @Get("overview")
  @StaffRoles("ANALYST")
  @ApiOperation({ summary: "Сводка: пользователи, активность, модерация" })
  overview() {
    return this.admin.overview();
  }

  @Get("remote-config")
  @StaffRoles("ADMIN")
  @ApiOperation({ summary: "Все параметры remote config" })
  listConfig() {
    return this.admin.listConfig();
  }

  @Put("remote-config/:key")
  @StaffRoles("ADMIN")
  @HttpCode(200)
  @ApiOperation({
    summary: "Создать/обновить параметр (версия + аудит автора)",
  })
  setConfig(
    @CurrentStaff() staff: StaffUserCtx,
    @Param("key") key: string,
    @Body() body: { value: unknown; description?: string },
  ) {
    return this.admin.setConfig(
      staff.staffUserId,
      key,
      body.value as never,
      body.description,
    );
  }

  @Delete("remote-config/:key")
  @StaffRoles("ADMIN")
  @ApiOperation({ summary: "Удалить параметр (с аудитом)" })
  deleteConfig(@CurrentStaff() staff: StaffUserCtx, @Param("key") key: string) {
    return this.admin.deleteConfig(staff.staffUserId, key);
  }

  @Get("monitoring")
  @StaffRoles("ANALYST")
  @ApiOperation({ summary: "Мониторинг: латентность БД, сессии, алерты" })
  monitoring() {
    return this.admin.monitoring();
  }
}
