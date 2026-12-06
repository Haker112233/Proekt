import { Module } from "@nestjs/common";
import { PasswordService } from "./password.service";

/** Отдельный модуль только для PasswordService — используется вне AuthModule (восстановление аккаунта). */
@Module({
  providers: [PasswordService],
  exports: [PasswordService],
})
export class PasswordServiceModule {}
