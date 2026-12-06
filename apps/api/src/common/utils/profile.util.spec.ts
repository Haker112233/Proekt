import {
  ageFromBirthDate,
  distanceKm,
  normalizeCity,
  roundDistance,
  zodiacFromBirthDate,
} from './profile.util';

describe('profile.util', () => {
  const NOW = new Date('2026-12-06T00:00:00.000Z');

  it('computes age with month/day precision', () => {
    expect(ageFromBirthDate(new Date('2000-12-06T00:00:00Z'), NOW)).toBe(26);
    expect(ageFromBirthDate(new Date('2000-12-07T00:00:00Z'), NOW)).toBe(25);
    expect(ageFromBirthDate(null)).toBeNull();
  });

  it('maps zodiac signs on boundaries', () => {
    expect(zodiacFromBirthDate(new Date('1995-12-22T00:00:00Z'))).toBe('capricorn');
    expect(zodiacFromBirthDate(new Date('1995-12-21T00:00:00Z'))).toBe('sagittarius');
    expect(zodiacFromBirthDate(new Date('1995-01-19T00:00:00Z'))).toBe('capricorn');
    expect(zodiacFromBirthDate(new Date('1995-01-20T00:00:00Z'))).toBe('aquarius');
    expect(zodiacFromBirthDate(new Date('1995-11-21T00:00:00Z'))).toBe('scorpio');
    expect(zodiacFromBirthDate(new Date('1995-11-22T00:00:00Z'))).toBe('sagittarius');
  });

  it('normalizes city names', () => {
    expect(normalizeCity('  Санкт-Петербург ')).toBe('санкт-петербург');
    expect(normalizeCity('Королёв')).toBe('королев');
    expect(normalizeCity('Нижний   Новгород')).toBe('нижний новгород');
    expect(normalizeCity('Ростов - на - Дону')).toBe('ростов-на-дону');
  });

  it('computes haversine distance Moscow→SPb ~635 km', () => {
    const d = distanceKm(55.7558, 37.6173, 59.9343, 30.3351);
    expect(d).toBeGreaterThan(600);
    expect(d).toBeLessThan(680);
  });

  it('rounds distance so exact coordinates are not revealed', () => {
    expect(roundDistance(0.2)).toBe(1);
    expect(roundDistance(4.4)).toBe(4);
    expect(roundDistance(23)).toBe(25);
    expect(roundDistance(137)).toBe(140);
  });
});
