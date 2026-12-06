import { Global, Module } from '@nestjs/common';
import Redis from 'ioredis';

export const REDIS_CLIENT = 'REDIS_CLIENT';

/**
 * Redis-клиент создаётся лениво и только если задан REDIS_URL.
 * Если URL не задан — провайдер возвращает null (очередям/presence нужен реальный Redis на соответствующих этапах).
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      useFactory: (): Redis | null => {
        const url = process.env.REDIS_URL;
        if (!url) {
          return null;
        }
        return new Redis(url, {
          lazyConnect: true,
          maxRetriesPerRequest: 1,
          enableReadyCheck: false,
          // Без этого при недоступном Redis команды «висят» в offline-очереди
          // вместо быстрой ошибки — фолбэк (rate-limit в памяти) не срабатывает.
          connectTimeout: 1500,
          enableOfflineQueue: false,
          retryStrategy: (times) => (times > 3 ? null : Math.min(times * 500, 2000)),
        });
      },
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule {}
