import { Logger } from '@nestjs/common';

type EnvRecord = Record<string, string | undefined>;

/**
 * Валидация окружения на старте.
 * В production секреты обязательны. В dev допустимы явные dev-значения из .env.example,
 * о чём пишется предупреждение в лог (но не значения секретов).
 */
export function validateEnv(config: EnvRecord): EnvRecord {
  const logger = new Logger('EnvValidation');
  const isProd = config.NODE_ENV === 'production';

  const requiredInProd = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
  const missing = requiredInProd.filter((key) => !config[key]?.trim());
  if (isProd && missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
  if (!isProd && missing.length > 0) {
    logger.warn(
      `Dev mode: missing ${missing.join(', ')} — используются значения по умолчанию только для локальной разработки.`,
    );
  }

  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    const value = config[key];
    if (value && value.length < 16) {
      throw new Error(`${key} must be at least 16 characters`);
    }
  }

  return {
    NODE_ENV: config.NODE_ENV ?? 'development',
    API_PORT: config.API_PORT ?? '3000',
    API_PREFIX: config.API_PREFIX ?? '/api/v1',
    DATABASE_URL:
      config.DATABASE_URL ??
      'postgresql://loveface:loveface_dev_password@localhost:5432/loveface_dev?schema=public',
    REDIS_URL: config.REDIS_URL ?? '',
    JWT_ACCESS_SECRET: config.JWT_ACCESS_SECRET ?? 'dev_only_access_secret_change_me_32',
    JWT_REFRESH_SECRET: config.JWT_REFRESH_SECRET ?? 'dev_only_refresh_secret_change_me_32',
    JWT_ACCESS_TTL: config.JWT_ACCESS_TTL ?? '15m',
    JWT_REFRESH_TTL_DAYS: config.JWT_REFRESH_TTL_DAYS ?? '30',
    SMS_PROVIDER: config.SMS_PROVIDER ?? 'dev-log',
  };
}
