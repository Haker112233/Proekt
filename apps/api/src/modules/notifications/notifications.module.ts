import { Module } from "@nestjs/common";
import { RealtimeModule } from "../../realtime/realtime.module";
import { AuthModule } from "../auth/auth.module";
import { NotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";
import { PushProvider } from "./push.provider";

/**
 * NotificationsModule (Этап 10): внутренний центр уведомлений, настройки/DND,
 * группировка лайков, устройства и push-токены.
 * Push: без ключей APNs/FCM — dev-драйвер (PUSH_DEV_MODE=true), иначе честный no-op.
 * Текст переписки в push не попадает никогда (проверяется тестом).
 */
@Module({
  imports: [AuthModule, RealtimeModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, PushProvider],
  exports: [NotificationsService, PushProvider],
})
export class NotificationsModule {}
