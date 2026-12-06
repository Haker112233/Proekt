import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { CallsService } from "./calls.service";
import { ConsentDto, FinishCallDto, StartCallDto } from "./dto/calls.dto";

@ApiTags("calls")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller()
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Post("chats/:chatId/call-consent")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Дать/отозвать согласие на звонки в этом чате (нужно согласие обоих)",
  })
  consent(
    @CurrentUser() auth: AuthUser,
    @Param("chatId") chatId: string,
    @Body() dto: ConsentDto,
  ) {
    return this.calls.setConsent(auth.userId, chatId, dto.granted);
  }

  @Get("chats/:chatId/call-consents")
  @ApiOperation({ summary: "Статусы согласий и доступность звонка" })
  consents(@CurrentUser() auth: AuthUser, @Param("chatId") chatId: string) {
    return this.calls.getConsents(auth.userId, chatId);
  }

  @Post("chats/:chatId/calls")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Начать звонок (LiveKit-токен только при настроенном сервере; секрет не отдаётся)",
  })
  start(
    @CurrentUser() auth: AuthUser,
    @Param("chatId") chatId: string,
    @Body() dto: StartCallDto,
  ) {
    return this.calls.start(auth.userId, chatId, dto.type);
  }

  @Post("calls/:id/accept")
  @HttpCode(201)
  @ApiOperation({
    summary: "Принять звонок (получатель) и получить свой токен",
  })
  accept(@CurrentUser() auth: AuthUser, @Param("id") id: string) {
    return this.calls.accept(auth.userId, id);
  }

  @Post("calls/:id/finish")
  @HttpCode(201)
  @ApiOperation({ summary: "Завершить/отклонить/отменить звонок" })
  finish(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
    @Body() dto: FinishCallDto,
  ) {
    return this.calls.finish(auth.userId, id, dto.status, dto.reason);
  }

  @Get("calls/:id/token")
  @ApiOperation({ summary: "Обновить LiveKit-токен по активному звонку" })
  token(@CurrentUser() auth: AuthUser, @Param("id") id: string) {
    return this.calls.token(auth.userId, id);
  }

  @Get("chats/:chatId/calls")
  @ApiOperation({ summary: "История звонков чата" })
  history(@CurrentUser() auth: AuthUser, @Param("chatId") chatId: string) {
    return this.calls.history(auth.userId, chatId);
  }
}
