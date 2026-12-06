import { Controller, Delete, Get, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { ProfileHistoryService } from "./profile-history.service";

@ApiTags("profile-history")
@ApiBearerAuth()
@RequiresPhoneVerified()
@Controller("profile-history")
export class ProfileHistoryController {
  constructor(private readonly history: ProfileHistoryService) {}

  @Get("viewed-me")
  @ApiOperation({
    summary:
      "Кто смотрел меня (уникальные зрители, число просмотров, последний)",
  })
  viewedMe(
    @CurrentUser() auth: AuthUser,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.history.viewedMe(
      auth.userId,
      cursor,
      limit ? Number(limit) : 20,
    );
  }

  @Get("viewed-by-me")
  @ApiOperation({ summary: "Кого смотрел я" })
  viewedByMe(
    @CurrentUser() auth: AuthUser,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.history.viewedByMe(
      auth.userId,
      cursor,
      limit ? Number(limit) : 20,
    );
  }

  @Delete("viewed-me")
  @ApiOperation({ summary: "Очистить историю «кто смотрел меня»" })
  clearViewedMe(@CurrentUser() auth: AuthUser) {
    return this.history.clearViewedMe(auth.userId);
  }

  @Delete("viewed-by-me")
  @ApiOperation({ summary: "Очистить историю «кого смотрел я»" })
  clearViewedByMe(@CurrentUser() auth: AuthUser) {
    return this.history.clearViewedByMe(auth.userId);
  }
}
