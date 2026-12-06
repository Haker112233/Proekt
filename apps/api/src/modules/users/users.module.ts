import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { MediaModule } from "../media/media.module";
import { PasswordServiceModule } from "../auth/password.service.module";
import { AccountDeletionController } from "./account-deletion.controller";
import { AccountDeletionService } from "./account-deletion.service";
import { BlocksController } from "./blocks.controller";
import { BlocksService } from "./blocks.service";

/**
 * Модуль пользователя: удаление аккаунта с окном восстановления (право субъекта ПДн
 * и требование App Store об удалении аккаунта из приложения).
 *
 * JwtModule регистрируется без секрета: токены восстановления подписываются отдельным
 * DELETION_RECOVERY_SECRET внутри сервиса (не пересекаются с access/refresh).
 */
@Module({
  imports: [MediaModule, PasswordServiceModule, JwtModule.register({})],
  controllers: [AccountDeletionController, BlocksController],
  providers: [AccountDeletionService, BlocksService],
  exports: [AccountDeletionService, BlocksService],
})
export class UsersModule {}
