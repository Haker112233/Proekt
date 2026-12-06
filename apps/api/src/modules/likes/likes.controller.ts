import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { LikesService } from "./likes.service";
import { LikeDto, LikeIdDto, ListQueryDto } from "./dto/likes.dto";
import { RateLimit } from "../../common/rate-limit/rate-limit.guard";

@ApiTags("likes")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller("likes")
export class LikesController {
  constructor(private readonly likes: LikesService) {}

  @RateLimit({ name: "likes.create", limit: 60, windowSec: 60 })
  @Post()
  @ApiOperation({
    summary:
      "Поставить лайк (идемпотентно; при взаимности сразу создаются мэтч и чат)",
  })
  like(@CurrentUser() auth: AuthUser, @Body() dto: LikeDto) {
    return this.likes.like(auth.userId, dto.targetProfileId);
  }

  @Post("cancel")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Отменить свой активный лайк (мэтч деактивируется, история сохраняется)",
  })
  cancel(@CurrentUser() auth: AuthUser, @Body() dto: LikeDto) {
    return this.likes.cancel(auth.userId, dto.targetProfileId);
  }

  @Post("decline")
  @HttpCode(201)
  @ApiOperation({ summary: "Отклонить входящий лайк (дизлайк)" })
  decline(@CurrentUser() auth: AuthUser, @Body() dto: LikeIdDto) {
    return this.likes.decline(auth.userId, dto.likeId);
  }

  @Get("incoming")
  @ApiOperation({ summary: "Входящие лайки (все бесплатны и видны полностью)" })
  incoming(@CurrentUser() auth: AuthUser, @Query() q: ListQueryDto) {
    return this.likes.incoming(auth.userId, q.cursor, 20);
  }

  @Get("outgoing")
  @ApiOperation({ summary: "Исходящие лайки" })
  outgoing(@CurrentUser() auth: AuthUser, @Query() q: ListQueryDto) {
    return this.likes.outgoing(auth.userId, q.cursor, 20);
  }

  @Get("mutual")
  @ApiOperation({ summary: "Взаимные (активные мэтчи)" })
  mutual(@CurrentUser() auth: AuthUser, @Query() q: ListQueryDto) {
    return this.likes.mutual(auth.userId, q.cursor, 20);
  }

  @Get("counters")
  @ApiOperation({ summary: "Счётчики для вкладки «Лайки»" })
  counters(@CurrentUser() auth: AuthUser) {
    return this.likes.counters(auth.userId);
  }
}
