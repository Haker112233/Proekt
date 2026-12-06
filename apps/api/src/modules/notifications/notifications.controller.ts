import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import {
  RegisterDeviceDto,
  UpdateNotificationPrefsDto,
} from "./dto/notifications.dto";
import { NotificationsService } from "./notifications.service";

@ApiTags("notifications")
@ApiBearerAuth()
@Controller("notifications")
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: "Лента уведомлений (cursor = createdAt ISO)" })
  list(
    @CurrentUser() auth: AuthUser,
    @Query("unreadOnly") unreadOnly?: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.notifications.list(auth.userId, {
      unreadOnly: unreadOnly === "true",
      cursor,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get("unread-counts")
  @ApiOperation({ summary: "Счётчики непрочитанных (всего и по типам)" })
  counts(@CurrentUser() auth: AuthUser) {
    return this.notifications.unreadCounts(auth.userId);
  }

  @Post(":id/read")
  @HttpCode(201)
  @ApiOperation({ summary: "Отметить уведомление прочитанным" })
  read(@CurrentUser() auth: AuthUser, @Param("id") id: string) {
    return this.notifications.markRead(auth.userId, id);
  }

  @Post("read-all")
  @HttpCode(201)
  @ApiOperation({ summary: "Отметить все прочитанными" })
  readAll(@CurrentUser() auth: AuthUser) {
    return this.notifications.markAllRead(auth.userId);
  }

  @Get("preferences")
  @ApiOperation({
    summary:
      "Настройки уведомлений (DND, mute по типам; безопасность не отключается)",
  })
  prefs(@CurrentUser() auth: AuthUser) {
    return this.notifications.getPrefs(auth.userId);
  }

  @Patch("preferences")
  @ApiOperation({ summary: "Обновить настройки уведомлений" })
  updatePrefs(
    @CurrentUser() auth: AuthUser,
    @Body() dto: UpdateNotificationPrefsDto,
  ) {
    return this.notifications.updatePrefs(
      auth.userId,
      dto as Record<string, unknown>,
    );
  }

  @Post("devices")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Зарегистрировать устройство и (опционально) push-токен; isPrimary — основное устройство",
  })
  registerDevice(
    @CurrentUser() auth: AuthUser,
    @Body() dto: RegisterDeviceDto,
  ) {
    return this.notifications.registerDevice(auth.userId, dto);
  }

  @Get("devices")
  @ApiOperation({ summary: "Мои устройства (токены не раскрываются)" })
  devices(@CurrentUser() auth: AuthUser) {
    return this.notifications.listDevices(auth.userId);
  }

  @Delete("devices/:id")
  @ApiOperation({ summary: "Отозвать устройство и его push-токены" })
  revoke(@CurrentUser() auth: AuthUser, @Param("id") id: string) {
    return this.notifications.revokeDevice(auth.userId, id);
  }
}
