import { Module } from '@nestjs/common';
import { AccountDeletionController } from './account-deletion.controller';
import { AccountDeletionService } from './account-deletion.service';

/**
 * Модуль пользователя: удаление аккаунта с окном восстановления (страховка прав субъекта ПДн
 * и требование App Store об удалении аккаунта из приложения).
 */
@Module({
  controllers: [AccountDeletionController],
  providers: [AccountDeletionService],
  exports: [AccountDeletionService],
})
export class UsersModule {}
