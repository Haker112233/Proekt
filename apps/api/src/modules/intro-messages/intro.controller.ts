import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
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
import { IntroMessageStatus } from "@prisma/client";
import type { Response } from "express";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { LikesService } from "../likes/likes.service";
import { SendIntroDto } from "./dto/intro.dto";
import { IntroService } from "./intro.service";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

@ApiTags("intro-messages")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller("intro-messages")
export class IntroController {
  constructor(
    private readonly intro: IntroService,
    private readonly likes: LikesService,
  ) {}

  @Post()
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  @ApiConsumes("multipart/form-data", "application/json")
  @ApiOperation({
    summary:
      "Отправить вступительное с лайком (одно на пару; текст/голос/видео; idempotencyKey)",
  })
  async send(
    @CurrentUser() auth: AuthUser,
    @Body() dto: SendIntroDto,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string },
  ) {
    const res = await this.intro.send(auth.userId, {
      targetProfileId: dto.targetProfileId,
      type: dto.type,
      text: dto.text,
      idempotencyKey: dto.idempotencyKey,
      file: file
        ? {
            buffer: file.buffer,
            declaredMime: file.mimetype,
            durationSec: dto.durationSec ? Number(dto.durationSec) : undefined,
          }
        : undefined,
    });
    return { intro: res.intro, created: res.created };
  }

  @Get("incoming")
  @ApiOperation({
    summary: "Входящие вступления (по статусу, по умолчанию все)",
  })
  incoming(
    @CurrentUser() auth: AuthUser,
    @Query("status") status?: IntroMessageStatus,
  ) {
    return this.intro.incoming(auth.userId, status);
  }

  @Get("outgoing")
  @ApiOperation({ summary: "Мои отправленные вступления и их статусы" })
  outgoing(@CurrentUser() auth: AuthUser) {
    return this.intro.outgoing(auth.userId);
  }

  @Post(":id/accept")
  @HttpCode(201)
  @ApiOperation({
    summary: "Принять вступление: ответный лайк создаёт мэтч и чат",
  })
  async accept(@CurrentUser() auth: AuthUser, @Param("id") id: string) {
    const intro = await this.intro.getForRecipient(auth.userId, id);
    // Ответный лайк — единственный путь к мэтчу, логика мэтча в LikesService (транзакция + чат).
    const like = await this.likes.like(auth.userId, intro.fromProfileId);
    const updated = await this.intro.markAccepted(intro.id);
    return { status: updated.status, like };
  }

  @Post(":id/decline")
  @HttpCode(201)
  @ApiOperation({ summary: "Отклонить вступление" })
  async decline(@CurrentUser() auth: AuthUser, @Param("id") id: string) {
    const intro = await this.intro.decide(auth.userId, id, "DECLINED");
    return { status: intro.status };
  }

  @Post(":id/ignore")
  @HttpCode(201)
  @ApiOperation({ summary: "Проигнорировать вступление" })
  async ignore(@CurrentUser() auth: AuthUser, @Param("id") id: string) {
    const intro = await this.intro.decide(auth.userId, id, "IGNORED");
    return { status: intro.status };
  }

  @Post(":id/report")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Пожаловаться на вступление (статус REPORTED; полноценные жалобы — Этап 11)",
  })
  async report(@CurrentUser() auth: AuthUser, @Param("id") id: string) {
    const intro = await this.intro.decide(auth.userId, id, "REPORTED");
    return { status: intro.status };
  }

  @Get(":id/media")
  @ApiOperation({
    summary:
      "Медиа вступления (голос/видео) — только отправитель или получатель",
  })
  async media(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
    @Res() res: Response,
  ) {
    const { buffer, mimeType } = await this.intro.readMedia(auth.userId, id);
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
  }
}
