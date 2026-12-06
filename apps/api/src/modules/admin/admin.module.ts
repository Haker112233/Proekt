import { Module } from "@nestjs/common";
import { StaffModule } from "../staff/staff.module";
import { AdminController } from "./admin.controller";
import { AdminService } from "./admin.service";
import { PublicConfigController } from "./public-config.controller";

/** AdminModule (Этап 11): поиск, статистика, remote config, мониторинг. */
@Module({
  imports: [StaffModule],
  controllers: [AdminController, PublicConfigController],
  providers: [AdminService],
})
export class AdminModule {}
