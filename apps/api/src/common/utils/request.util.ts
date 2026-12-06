import type { Request } from 'express';

/**
 * IP клиента для rate-limit и хеша в сессии. За прокси нужен корректный
 * `trust proxy`; пока конфигурация прокси не утверждена (см. OPEN_QUESTIONS),
 * берём только прямое подключение и первый hop X-Forwarded-For.
 */
export function clientIp(req: Request): string | null {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0]!.trim();
  }
  return req.ip ?? req.socket?.remoteAddress ?? null;
}

export function userAgent(req: Request): string | null {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua : null;
}
