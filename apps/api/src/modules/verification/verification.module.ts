import { Module } from "@nestjs/common";
import { MediaModule } from "../media/media.module";
import { StaffModule } from "../staff/staff.module";
import {
  AdminVerificationController,
  VerificationController,
} from "./verification.controller";
import { VerificationService } from "./verification.service";

/**
 * Верификация профиля: селфи-заявка → ручная проверка модерацией → значок «проверен».
 * Автоматическое сравнение лиц НЕ выполняется (нет правового решения Q7 и провайдера);
 * селфи удаляется после решения. Подробности — docs/api/VERIFICATION_API.md.
 */
@Module({
  imports: [MediaModule, StaffModule],
  controllers: [VerificationController, AdminVerificationController],
  providers: [VerificationService],
  exports: [VerificationService],
})
export class VerificationModule {}
