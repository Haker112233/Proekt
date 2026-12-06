import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { StaffModule } from "../staff/staff.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { RealtimeModule } from "../../realtime/realtime.module";
import { AdminModerationController } from "./admin-moderation.controller";
import { ModerationService } from "./moderation.service";
import { ReportsController } from "./reports.controller";

/**
 * ModerationModule (Этап 11): жалобы, очередь, решения, апелляции, аудит.
 * AI-триаж не имитируется (Q3): приоритет очереди — по правилам категорий.
 */
@Module({
  imports: [AuthModule, StaffModule, NotificationsModule, RealtimeModule],
  controllers: [ReportsController, AdminModerationController],
  providers: [ModerationService],
  exports: [ModerationService],
})
export class ModerationModule {}
