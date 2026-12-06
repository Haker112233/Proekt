/**
 * Доменные утилиты: возраст, e-mail, телефоны, коды.
 * Секреты и телефоны в открытом виде в логи не пишем — используйте sha256Hex/normalizePhone.
 */

export const MIN_AGE = 18;
/** Верхняя граница доверия к дате рождения: защита от опечаток. */
export const MAX_AGE = 120;

/** Полных лет на дату `now`. */
export function fullYearsBetween(birthDate: Date, now: Date = new Date()): number {
  let years = now.getUTCFullYear() - birthDate.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - birthDate.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < birthDate.getUTCDate())) {
    years -= 1;
  }
  return years;
}

export function isAdult(birthDate: Date, now: Date = new Date()): boolean {
  const age = fullYearsBetween(birthDate, now);
  return age >= MIN_AGE && age <= MAX_AGE;
}

/** ISO-дата без времени; строгий формат YYYY-MM-DD. */
export function parseBirthDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  // Отсекаем нормализацию вроде 2023-02-31 -> 03-03.
  if (date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

/**
 * Нормализация телефона к E.164. Поддерживаются только форматы, которые
 * явно требуют код страны: 8XXXXXXXXXX (RU) и +<digits> (7–15 цифр).
 * Возвращает null, если номер невозможно однозначно нормализовать.
 */
export function toE164(raw: string): string | null {
  const trimmed = raw.trim().replace(/[\s\-()]/g, '');
  let digits: string;
  if (trimmed.startsWith('+')) {
    digits = trimmed.slice(1).replace(/\D/g, '');
  } else if (trimmed.startsWith('8') && trimmed.length === 11) {
    digits = `7${trimmed.slice(1)}`;
  } else if (/^7\d{10}$/.test(trimmed)) {
    digits = trimmed;
  } else {
    return null;
  }
  if (!/^\d{10,15}$/.test(digits)) return null;
  return `+${digits}`;
}

/**
 * Каноническое представление телефона для хеша: только цифры.
 * Так +7 999 … и 8999 … дают один и тот же phoneHash.
 */
export function canonicalPhone(e164: string): string {
  return e164.replace(/\D/g, '');
}

/** Криптостойкий numeric-код заданной длины (без ведущих нулей не требуется). */
export function numericCode(length: number, randomInt: (max: number) => number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String(randomInt(10));
  return out;
}
