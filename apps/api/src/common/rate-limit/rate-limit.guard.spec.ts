import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { RateLimitGuard, type RateLimitRule } from "./rate-limit.guard";
import { RateLimitService } from "./rate-limit.service";

/** Фейковый execution context с настраиваемыми handler/body/ip/user. */
function contextWith(req: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => () => undefined,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

function guardFor(rule: RateLimitRule | undefined, hits: string[]) {
  const reflector = {
    getAllAndOverride: () => rule,
  } as unknown as Reflector;
  const service = {
    hit: async (key: string) => {
      hits.push(key);
      return { allowed: true, remaining: 1, retryAfterSec: 0 };
    },
  } as unknown as RateLimitService;
  return new RateLimitGuard(reflector, service);
}

describe("RateLimitGuard", () => {
  it("пропускает маршрут без правила", async () => {
    const hits: string[] = [];
    const guard = guardFor(undefined, hits);
    await expect(guard.canActivate(contextWith({ ip: "1.1.1.1" }))).resolves.toBe(
      true,
    );
    expect(hits).toHaveLength(0);
  });

  it("для auth.* добавляет хеш логина к IP: пользователи за одним NAT не делят лимит", async () => {
    const hits: string[] = [];
    const guard = guardFor(
      { name: "auth.login", limit: 20, windowSec: 300 },
      hits,
    );
    await guard.canActivate(
      contextWith({ ip: "10.0.0.1", body: { email: " A@Example.com " } }),
    );
    await guard.canActivate(
      contextWith({ ip: "10.0.0.1", body: { email: "b@example.com" } }),
    );
    expect(hits).toHaveLength(2);
    expect(hits[0]).toMatch(/^auth\.login:10\.0\.0\.1:[0-9a-f]{16}$/);
    expect(hits[1]).toMatch(/^auth\.login:10\.0\.0\.1:[0-9a-f]{16}$/);
    expect(hits[0]).not.toBe(hits[1]);
    // Логин нормализуется до хеширования (регистр/пробелы не создают новый ключ).
    const hits2: string[] = [];
    const guard2 = guardFor(
      { name: "auth.login", limit: 20, windowSec: 300 },
      hits2,
    );
    await guard2.canActivate(
      contextWith({ ip: "10.0.0.1", body: { email: "a@example.com" } }),
    );
    await guard2.canActivate(
      contextWith({ ip: "10.0.0.1", body: { email: " A@EXAMPLE.com " } }),
    );
    expect(hits2[0]).toBe(hits2[1]);
  });

  it("без логина в теле (SMS/refresh) остаётся только IP", async () => {
    const hits: string[] = [];
    const guard = guardFor(
      { name: "auth.register", limit: 5, windowSec: 60 },
      hits,
    );
    await guard.canActivate(contextWith({ ip: "10.0.0.2", body: {} }));
    expect(hits[0]).toBe("auth.register:10.0.0.2");
  });

  it("для остальных правил ключ — пользователь", async () => {
    const hits: string[] = [];
    const guard = guardFor({ name: "likes.create", limit: 60, windowSec: 60 }, hits);
    await guard.canActivate(
      contextWith({ ip: "10.0.0.3", user: { userId: "u-1" } }),
    );
    expect(hits[0]).toBe("likes.create:u-1");
  });
});
