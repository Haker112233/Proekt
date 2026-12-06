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
import { ProfileViewSource } from "@prisma/client";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { DiscoveryService } from "./discovery.service";
import { DiscoveryQueryDto, SkipDto, TrackViewDto } from "./dto/discovery.dto";

@ApiTags("discovery")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller("discovery")
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Get("feed")
  @ApiOperation({
    summary:
      "Лента знакомств с фильтрами, balanced-ранжированием и пагинацией (без точных координат)",
  })
  feed(@CurrentUser() auth: AuthUser, @Query() dto: DiscoveryQueryDto) {
    return this.discovery.feed(auth.userId, dto);
  }

  @Post("skip")
  @HttpCode(201)
  @ApiOperation({
    summary: "Пропустить анкету (скрыта 7 дней, затем может появиться снова)",
  })
  skip(@CurrentUser() auth: AuthUser, @Body() dto: SkipDto) {
    return this.discovery.skip(auth.userId, dto.targetProfileId);
  }

  @Post("skips/restore")
  @HttpCode(201)
  @ApiOperation({
    summary: "Вернуть пропущенные анкеты (только пропуски младше 7 дней)",
  })
  restore(@CurrentUser() auth: AuthUser) {
    return this.discovery.restoreSkipped(auth.userId);
  }

  @Get("profiles/:id")
  @ApiOperation({
    summary:
      "Полная карточка анкеты по id (без телефона/email/точных координат)",
  })
  profile(@CurrentUser() auth: AuthUser, @Param("id") id: string) {
    return this.discovery.profileCard(auth.userId, id);
  }

  @Post("views")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Зафиксировать просмотр анкеты (источник: DISCOVERY/SEARCH/PROFILE_OPEN/FAVORITES)",
  })
  async track(@CurrentUser() auth: AuthUser, @Body() dto: TrackViewDto) {
    await this.discovery.trackView(
      auth.userId,
      dto.profileId,
      (dto.source ?? "PROFILE_OPEN") as ProfileViewSource,
    );
    return { recorded: true };
  }
}
