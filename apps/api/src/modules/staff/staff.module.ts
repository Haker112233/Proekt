import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { AuthModule } from "../auth/auth.module";
import { PasswordService } from "../auth/password.service";
import { StaffService } from "./staff.service";
import { StaffAuthGuard } from "../../common/guards/staff-auth.guard";
import { StaffController } from "./staff.controller";

/**
 * StaffModule (Этап 11): сотрудники, RBAC-иерархия, вход с MFA-челленджем (dev-режим),
 * guard для админских маршрутов.
 */
@Module({
  imports: [AuthModule, JwtModule.register({})],
  controllers: [StaffController],
  providers: [StaffService, StaffAuthGuard, PasswordService],
  exports: [StaffService, StaffAuthGuard],
})
export class StaffModule {}
