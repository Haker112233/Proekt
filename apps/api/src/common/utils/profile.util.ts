/**
 * Утилиты профиля: возраст, зодиак, нормализация города, округление расстояния.
 * Точные координаты никогда не покидают сервер: наружу — только округлённое расстояние.
 */

export function ageFromBirthDate(birthDate: Date | null | undefined, now: Date = new Date()): number | null {
  if (!birthDate) return null;
  let age = now.getUTCFullYear() - birthDate.getUTCFullYear();
  const md = now.getUTCMonth() - birthDate.getUTCMonth();
  if (md < 0 || (md === 0 && now.getUTCDate() < birthDate.getUTCDate())) age -= 1;
  return age;
}

const ZODIAC: Array<{ code: string; from: [number, number] }> = [
  { code: 'capricorn', from: [12, 22] },
  { code: 'aquarius', from: [1, 20] },
  { code: 'pisces', from: [2, 19] },
  { code: 'aries', from: [3, 21] },
  { code: 'taurus', from: [4, 20] },
  { code: 'gemini', from: [5, 21] },
  { code: 'cancer', from: [6, 21] },
  { code: 'leo', from: [7, 23] },
  { code: 'virgo', from: [8, 23] },
  { code: 'libra', from: [9, 23] },
  { code: 'scorpio', from: [10, 23] },
  { code: 'sagittarius', from: [11, 22] },
];

/** Знак зодиака вычисляется на сервере из даты рождения пользователя. */
export function zodiacFromBirthDate(birthDate: Date): string {
  const month = birthDate.getUTCMonth() + 1;
  const day = birthDate.getUTCDate();
  // Идём от знака к знаку: последний, чья дата начала ≤ дате рождения.
  let current = 'capricorn';
  for (const z of ZODIAC) {
    const [m, d] = z.from;
    if (month > m || (month === m && day >= d)) current = z.code;
  }
  // 22–31 декабря относятся к Козерогу, а не к убывающему Стрельцу.
  if (month === 12 && day >= 22) current = 'capricorn';
  // 1–19 января — тоже Козерог (не покрывается возрастающей последовательностью с Aquarius).
  if (month === 1 && day < 20) current = 'capricorn';
  return current;
}

/** Нормализация города для фильтров: нижний регистр, без пробелов и «ё». */
export function normalizeCity(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*/g, '-');
}

const GENDER_LABEL: Record<string, string> = {
  MALE: 'Мужчина',
  FEMALE: 'Женщина',
};

export function genderLabel(gender: string): string {
  return GENDER_LABEL[gender] ?? gender;
}

/**
 * Расстояние по формуле гаверсинуса (км). Точное значение используется
 * только для серверной фильтрации; клиенту отдаётся округлённое (см. roundDistance).
 */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Округление для публичного API: до 1 км, до 5 км на дальних дистанциях.
 * Позволяет показывать «примерно», не раскрывая точное местоположение.
 */
export function roundDistance(km: number): number {
  if (km < 1) return 1;
  if (km < 10) return Math.round(km);
  if (km < 50) return Math.round(km / 5) * 5;
  return Math.round(km / 10) * 10;
}
