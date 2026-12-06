import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import { forbidden, unauthorized } from "../errors/app-error";
import { STAFF_ROLES_KEY, StaffUserCtx } from "../decorators/staff.decorators";
import { ROLE_WEIGHT, StaffService } from "../../modules/staff/staff.service";

/**
 * Guard персонала. Маршрут помечается @StaffAuth() в контроллере admin;
 * глобальный JwtAuthGuard создан, чтобы не конфликтовать, через @Public().
 * Роль проверяется на сервере по иерархии ROLE_WEIGHT — клиент не может повысить себя.
 */
@Injectable()
export class StaffAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly staff: StaffService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context
      .switchToHttp()
      .getRequest<Request & { staffUser?: StaffUserCtx }>();
    const header = req.headers.authorization ?? "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token)
      throw unauthorized("Требуется авторизация персонала", "UNAUTHORIZED");
    const principal = await this.staff.verifyToken(token);
    if (!principal)
      throw unauthorized("Токен персонала недействителен", "TOKEN_INVALID");
    const required =
      this.reflector.getAllAndOverride<any[]>(STAFF_ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    if (required.length > 0) {
      const min = Math.min(
        ...required.map((r) => ROLE_WEIGHT[r as keyof typeof ROLE_WEIGHT]),
      );
      if (ROLE_WEIGHT[principal.role] < min)
        throw forbidden("Недостаточно прав для действия", "FORBIDDEN");
    }
    req.staffUser = principal;
    return true;
  }
}
