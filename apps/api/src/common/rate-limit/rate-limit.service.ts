import { Inject, Injectable, Logger } from "@nestjs/common";
import type Redis from "ioredis";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

/**
 * Rate limiting поверх Redis (INCR + EXPIRE), а без Redis — in-memory фолбэк
 * (только для одной инстанции; в production обязателен Redis, см. PROJECT_STATUS).
 * Ключи не содержат ПДн: наружу передаётся уже хешированный идентификатор.
 */
@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);
  private readonly memory = new Map<
    string,
    { count: number; resetAt: number }
  >();

  constructor(@Inject("REDIS_CLIENT") private readonly redis: Redis | null) {}

  async hit(
    key: string,
    limit: number,
    windowSec: number,
  ): Promise<RateLimitResult> {
    if (this.redis) {
      try {
        const fullKey = `rl:${key}`;
        const count = await this.redis.incr(fullKey);
        if (count === 1) await this.redis.expire(fullKey, windowSec);
        const ttl = await this.redis.ttl(fullKey);
        return {
          allowed: count <= limit,
          remaining: Math.max(0, limit - count),
          retryAfterSec: Math.max(1, ttl > 0 ? ttl : windowSec),
        };
      } catch (error) {
        // Redis недоступен — не блокируем бизнес, но пишем ошибку и используем фолбэк.
        this.logger.error(
          `Redis rate-limit failed: ${(error as Error).message}`,
        );
      }
    }
    const now = Date.now();
    const entry = this.memory.get(key);
    if (!entry || entry.resetAt <= now) {
      this.memory.set(key, { count: 1, resetAt: now + windowSec * 1000 });
      return { allowed: true, remaining: limit - 1, retryAfterSec: windowSec };
    }
    entry.count += 1;
    return {
      allowed: entry.count <= limit,
      remaining: Math.max(0, limit - entry.count),
      retryAfterSec: Math.ceil((entry.resetAt - now) / 1000),
    };
  }

  async reset(key: string): Promise<void> {
    this.memory.delete(key);
    if (this.redis) {
      try {
        await this.redis.del(`rl:${key}`);
      } catch {
        /* фолбэк: memory уже очищен */
      }
    }
  }
}
