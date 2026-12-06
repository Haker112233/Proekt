import { Module } from "@nestjs/common";
import { PrivacyController } from "./privacy.controller";
import { PrivacyService } from "./privacy.service";

/**
 * Приватность и права субъекта ПДн:
 * - настройки приватности (кто видит онлайн/расстояние, вступительные, видимость профиля);
 * - экспорт моих данных (машиночитаемый JSON, без чужих ПДн и без секретов).
 */
@Module({
  controllers: [PrivacyController],
  providers: [PrivacyService],
  exports: [PrivacyService],
})
export class PrivacyModule {}
