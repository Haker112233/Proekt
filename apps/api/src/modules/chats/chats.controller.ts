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
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { ChatsService } from "./chats.service";
import { ChatsQueryDto, MarkReadDto, MuteDto, PinDto } from "./dto/chats.dto";

@ApiTags("chats")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller("chats")
export class ChatsController {
  constructor(private readonly chats: ChatsService) {}

  @Get()
  @ApiOperation({
    summary: "Список чатов: закреплённые сверху, поиск, непрочитанные",
  })
  list(@CurrentUser() auth: AuthUser, @Query() q: ChatsQueryDto) {
    return this.chats.list(auth.userId, {
      query: q.query,
      pinnedOnly: q.pinned === "true",
    });
  }

  @Patch(":id/pin")
  @ApiOperation({ summary: "Закрепить/открепить чат" })
  pin(
    @CurrentUser() auth: AuthUser,
    @Param("id") chatId: string,
    @Body() dto: PinDto,
  ) {
    return this.chats.pin(auth.userId, chatId, dto.pinned);
  }

  @Patch(":id/mute")
  @ApiOperation({ summary: "Выключить/включить уведомления по чату" })
  mute(
    @CurrentUser() auth: AuthUser,
    @Param("id") chatId: string,
    @Body() dto: MuteDto,
  ) {
    return this.chats.mute(auth.userId, chatId, dto.muted);
  }

  @Post(":id/read")
  @HttpCode(201)
  @ApiOperation({ summary: "Отметить чат прочитанным" })
  read(
    @CurrentUser() auth: AuthUser,
    @Param("id") chatId: string,
    @Body() dto: MarkReadDto,
  ) {
    return this.chats.markRead(auth.userId, chatId, dto.messageId);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOperation({ summary: "Удалить чат у себя (у собеседника остаётся)" })
  async remove(
    @CurrentUser() auth: AuthUser,
    @Param("id") chatId: string,
  ): Promise<void> {
    await this.chats.removeForMe(auth.userId, chatId);
  }

  @Delete(":id/history")
  @ApiOperation({ summary: "Очистить историю чата у себя (MessageVisibility)" })
  clear(@CurrentUser() auth: AuthUser, @Param("id") chatId: string) {
    return this.chats.clearHistory(auth.userId, chatId);
  }
}
