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
  Res,
  UploadedFile,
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
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { AppError, ErrorCodes } from "../../common/errors/app-error";
import {
  DeleteMessageDto,
  EditMessageDto,
  SendMessageDto,
  VisibilityDto,
} from "./dto/messages.dto";
import { MessagesService } from "./messages.service";
import { RateLimit } from "../../common/rate-limit/rate-limit.guard";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

@ApiTags("messages")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller()
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @RateLimit({ name: "messages.send", limit: 60, windowSec: 60 })
  @Post("chats/:chatId/messages")
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  @ApiConsumes("multipart/form-data", "application/json")
  @ApiOperation({
    summary:
      "Отправить сообщение (текст/голос/видео-кружок/фото/видео; ≤300 c; clientMessageId для offline queue)",
  })
  async send(
    @CurrentUser() auth: AuthUser,
    @Param("chatId") chatId: string,
    @Body() dto: SendMessageDto,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string },
  ) {
    const res = await this.messages.send(auth.userId, {
      chatId,
      clientMessageId: dto.clientMessageId,
      type: dto.type,
      text: dto.text,
      replyToId: dto.replyToId,
      durationSec: dto.durationSec ? Number(dto.durationSec) : undefined,
      viewOnce: dto.viewOnce === "true",
      file: file
        ? { buffer: file.buffer, declaredMime: file.mimetype }
        : undefined,
    });
    return res;
  }

  @Get("chats/:chatId/messages")
  @ApiOperation({
    summary: "История сообщений (курсор, скрытые у меня не показываются)",
  })
  history(
    @CurrentUser() auth: AuthUser,
    @Param("chatId") chatId: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.messages.history(
      auth.userId,
      chatId,
      cursor,
      limit ? Number(limit) : 30,
    );
  }

  @Patch("messages/:id")
  @ApiOperation({ summary: "Редактировать своё текстовое сообщение" })
  edit(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
    @Body() dto: EditMessageDto,
  ) {
    return this.messages.edit(auth.userId, id, dto.text);
  }

  @Delete("messages/:id")
  @ApiOperation({
    summary: "Удалить сообщение: у всех (автор) или у себя (MessageVisibility)",
  })
  delete(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
    @Body() dto: DeleteMessageDto,
  ) {
    return this.messages.delete(auth.userId, id, dto.scope);
  }

  @Patch("messages/:id/visibility")
  @ApiOperation({
    summary: "Видимость сообщения у меня (отдельная модель MessageVisibility)",
  })
  visibility(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
    @Body() dto: VisibilityDto,
  ) {
    return this.messages.setVisibility(auth.userId, id, dto.visible);
  }

  @Get("messages/attachments/:id")
  @ApiOperation({
    summary:
      "Скачать вложение; одноразовое медиа доступно ровно один раз (410 повторно)",
  })
  async attachment(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
    @Res() res: Response,
  ) {
    const { buffer, mimeType } = await this.messages.openAttachment(
      auth.userId,
      id,
    );
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
  }

  @Get("messages/status")
  @ApiOperation({ summary: "Статус прочтения (по lastReadAt собеседника)" })
  statuses(
    @CurrentUser() auth: AuthUser,
    @Query("chatId") chatId: string,
    @Query("ids") ids?: string,
  ) {
    const list = (ids ?? "").split(",").filter(Boolean);
    if (!chatId || list.length === 0)
      throw new AppError(ErrorCodes.VALIDATION, "Нужны chatId и ids", 400);
    return this.messages.statuses(auth.userId, chatId, list);
  }
}
