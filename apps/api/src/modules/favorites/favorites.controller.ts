import {
  Body,
  Controller,
  Delete,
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
import { FavoritesService } from "./favorites.service";
import { AddFavoriteDto, FavoriteListQueryDto } from "./dto/favorites.dto";

@ApiTags("favorites")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller("favorites")
export class FavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Post()
  @ApiOperation({
    summary: "Добавить в избранное (без уведомления владельцу и без лайка)",
  })
  add(@CurrentUser() auth: AuthUser, @Body() dto: AddFavoriteDto) {
    return this.favorites.add(auth.userId, dto.targetProfileId);
  }

  @Delete(":profileId")
  @HttpCode(204)
  @ApiOperation({ summary: "Удалить из избранного по id анкеты" })
  async remove(
    @CurrentUser() auth: AuthUser,
    @Param("profileId") profileId: string,
  ): Promise<void> {
    await this.favorites.remove(auth.userId, profileId);
  }

  @Delete("by-id/:favoriteId")
  @HttpCode(204)
  @ApiOperation({ summary: "Удалить из избранного по id записи" })
  async removeById(
    @CurrentUser() auth: AuthUser,
    @Param("favoriteId") favoriteId: string,
  ): Promise<void> {
    await this.favorites.removeById(auth.userId, favoriteId);
  }

  @Get()
  @ApiOperation({
    summary:
      "Избранное: поиск по имени/городу и сортировка (added/name/age/activity)",
  })
  list(@CurrentUser() auth: AuthUser, @Query() q: FavoriteListQueryDto) {
    return this.favorites.list(auth.userId, q);
  }
}
