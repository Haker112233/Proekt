import { Body, Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { AccountDeletionService } from './account-deletion.service';
import { RateLimit } from '../../common/rate-limit/rate-limit.guard';

class RequestDeletionDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** Удаление аккаунта пользователем (требование App Store + право субъекта ПДн). */
@ApiTags('account')
@ApiBearerAuth()
@Controller()
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Post('account/deletion-request')
  @HttpCode(201)
  @RateLimit({ name: 'account.deletion', limit: 5, windowSec: 3600 })
  @ApiOperation({
    summary: 'Запросить удаление аккаунта (30 дней на восстановление, доступ закрыт сразу)',
  })
  request(@CurrentUser() auth: AuthUser, @Body() dto: RequestDeletionDto) {
    return this.deletion.request(auth.userId, dto.reason);
  }

  @Delete('account/deletion-request')
  @ApiOperation({ summary: 'Восстановить аккаунт в течение срока (отмена удаления)' })
  cancel(@CurrentUser() auth: AuthUser) {
    return this.deletion.cancel(auth.userId);
  }

  @Get('account/deletion-request')
  @ApiOperation({ summary: 'Статус запроса на удаление' })
  status(@CurrentUser() auth: AuthUser) {
    return this.deletion.status(auth.userId);
  }
}
