import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { createHash } from "node:crypto";
import type { Request } from "express";
import { conflict } from "../errors/app-error";
import { RateLimitService } from "./rate-limit.service";

export const RATE_LIMIT_KEY = "rateLimit";
export interface RateLimitRule {
  /** Накопительное имя правила (входит в ключ). */
  name: string;
  limit: number;
  windowSec: number;
}
/** Ограничение частоты на маршрут: @RateLimit({ name: 'likes', limit: 30, windowSec: 60 }). */
export const RateLimit =
  (rule: RateLimitRule) =>
  (target: any, key?: string, descriptor?: PropertyDescriptor) => {
    Reflect.defineMetadata(RATE_LIMIT_KEY, rule, descriptor?.value ?? target);
    return descriptor ?? target;
  };

/**
 * Глобальный guard ограничения частоты для «горячих» маршрутов.
 * Ключ = имя правила + пользователь (или IP для анонимных). Redis есть — счёт в Redis,
 * иначе in-memory (см. RateLimitService) — при рестарте счётчик сбрасывается, это dev-допущение.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimit: RateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<RateLimitRule | undefined>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!rule) return true;
    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: { userId?: string } }>();
    // Для логина/регистрации до аутентификации учитываем также нормализованный
    // логин из тела: иначе все пользователи за одним NAT/IP (офис, мобильный
    // оператор) делят один счётчик. IP остаётся как жёсткий верхний предел.
    const loginScoped = rule.name.startsWith("auth.");
    const rawLogin =
      loginScoped && typeof req.body === "object" && req.body
        ? ((req.body as Record<string, unknown>).email ??
          (req.body as Record<string, unknown>).phone)
        : undefined;
    const loginTag =
      typeof rawLogin === "string" && rawLogin.trim()
        ? `:${createHash("sha256").update(rawLogin.trim().toLowerCase()).digest("hex").slice(0, 16)}`
        : "";
    const identity = `${req.user?.userId ?? req.ip ?? "anon"}${loginTag}`;
    const result = await this.rateLimit.hit(
      `${rule.name}:${identity}`,
      rule.limit,
      rule.windowSec,
    );
    if (!result.allowed) {
      throw conflict(
        `Слишком часто. Повторите через ${result.retryAfterSec} с.`,
        "RATE_LIMITED",
      );
    }
    return true;
  }
}
