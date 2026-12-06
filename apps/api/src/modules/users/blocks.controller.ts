import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { BlocksService } from "./blocks.service";
import { RateLimit } from "../../common/rate-limit/rate-limit.guard";

class BlockDto {
  @IsUUID()
  profileId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

/** Блокировка пользователей (требование App Store для UGC-приложений к механизму жалоб). */
@ApiTags("blocks")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller("blocks")
export class BlocksController {
  constructor(private readonly blocks: BlocksService) {}

  @Get()
  @ApiOperation({ summary: "Мой список блокировок" })
  list(@CurrentUser() auth: AuthUser) {
    return this.blocks.list(auth.userId);
  }

  @Post()
  @HttpCode(201)
  @RateLimit({ name: "blocks.create", limit: 60, windowSec: 3600 })
  @ApiOperation({
    summary: "Заблокировать пользователя (лента/чаты/лайки разрываются сразу)",
  })
  block(@CurrentUser() auth: AuthUser, @Body() dto: BlockDto) {
    return this.blocks.block(auth.userId, dto.profileId, dto.reason);
  }

  @Delete(":profileId")
  @HttpCode(200)
  @ApiOperation({
    summary: "Снять блокировку (чат/мэтч не восстанавливаются автоматически)",
  })
  unblock(
    @CurrentUser() auth: AuthUser,
    @Param("profileId") profileId: string,
  ) {
    return this.blocks.unblock(auth.userId, profileId);
  }
}
