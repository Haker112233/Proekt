import { SetMetadata } from "@nestjs/common";
import { StaffRole } from "@prisma/client";

/** Минимальная роль персонала для маршрута (иерархия в ROLE_WEIGHT). */
export const STAFF_ROLES_KEY = "staffMinRoles";
export const StaffRoles = (...roles: StaffRole[]) =>
  SetMetadata(STAFF_ROLES_KEY, roles);

export interface StaffUserCtx {
  staffUserId: string;
  role: StaffRole;
  email: string;
}
