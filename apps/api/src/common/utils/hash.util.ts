import { createHash, randomBytes } from 'node:crypto';

/** SHA-256 hex — для хешей refresh-токенов и поиска по телефону (в БД не храним открытые значения). */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Случайный opaque-токен (refresh/session), url-safe. */
export function randomToken(bytes = 48): string {
  return randomBytes(bytes).toString('base64url');
}

/** Нормализация телефона к E.164-подобному виду: оставляем +, если есть, и цифры. */
export function normalizePhone(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}
