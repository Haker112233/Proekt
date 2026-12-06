import { Body, Controller, Delete, Get, HttpCode, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/auth.decorators";
import { AccountDeletionService } from "./account-deletion.service";
import { RateLimit } from "../../common/rate-limit/rate-limit.guard";

class RequestDeletionDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

class RecoverTokenDto {
  @IsString()
  @IsNotEmpty()
  token!: string;
}

class RecoverPasswordDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;
}

/**
 * Удаление аккаунта (требование App Store + право субъекта ПДн).
 *
 * Внимание: после запроса все сессии отзываются, поэтому восстановление идёт по отдельному
 * подписанному токену (в ответе на запрос), по паролю e-mail или иным проверенным каналом —
 * не по Bearer, который уже недействителен.
 */
@ApiTags("account")
@ApiBearerAuth()
@Controller()
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Post("account/deletion-request")
  @HttpCode(201)
  @RateLimit({ name: "account.deletion", limit: 5, windowSec: 3600 })
  @ApiOperation({
    summary:
      "Запросить удаление аккаунта (30 дней на восстановление, доступ закрыт сразу)",
  })
  request(@CurrentUser() auth: AuthUser, @Body() dto: RequestDeletionDto) {
    return this.deletion.request(auth.userId, dto.reason);
  }

  @Delete("account/deletion-request")
  @ApiOperation({ summary: "Отменить удаление, пока сессия ещё действительна" })
  cancel(@CurrentUser() auth: AuthUser) {
    return this.deletion.cancel(auth.userId);
  }

  @Get("account/deletion-request")
  @ApiOperation({ summary: "Статус запроса на удаление" })
  status(@CurrentUser() auth: AuthUser) {
    return this.deletion.status(auth.userId);
  }

  // --- Публичное восстановление (сессии уже отозваны) ---

  @Public()
  @Post("account/deletion-request/recover")
  @HttpCode(200)
  @RateLimit({ name: "account.recover.token", limit: 10, windowSec: 3600 })
  @ApiOperation({
    summary:
      "Восстановить аккаунт по подписанному токену из ответа на запрос удаления",
  })
  recoverByToken(@Body() dto: RecoverTokenDto) {
    return this.deletion.recoverByToken(dto.token);
  }

  @Public()
  @Post("account/deletion-request/recover/password")
  @HttpCode(200)
  @RateLimit({ name: "account.recover.password", limit: 10, windowSec: 3600 })
  @ApiOperation({
    summary: "Восстановить аккаунт по e-mail и паролю (если токен утерян)",
  })
  recoverByPassword(@Body() dto: RecoverPasswordDto) {
    return this.deletion.recoverByPassword(dto.email, dto.password);
  }
}
