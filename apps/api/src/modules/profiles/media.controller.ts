import { Controller, Get, Param, Res } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { MediaService } from "./media.service";

/**
 * Отдача медиа с проверкой прав (не публичная статика).
 * Кэш запрещён: URL не должен переиспользоваться после отзыва доступа.
 */
@ApiTags("media")
@ApiBearerAuth()
@Controller("media")
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Get("photo/:id")
  @ApiOperation({
    summary: "Фото профиля (владелец или активная чужая анкета)",
  })
  async photo(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
    @Res() res: Response,
  ) {
    const { buffer, mimeType } = await this.media.readPhotoForUser(
      id,
      auth.userId,
    );
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
  }

  @Get("video/:id")
  @ApiOperation({
    summary: "Видео профиля (владелец или активная чужая анкета)",
  })
  async video(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
    @Res() res: Response,
  ) {
    const { buffer, mimeType } = await this.media.readVideoForUser(
      id,
      auth.userId,
    );
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
  }
}
