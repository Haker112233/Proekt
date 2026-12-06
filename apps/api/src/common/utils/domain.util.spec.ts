import {
  canonicalPhone,
  fullYearsBetween,
  isAdult,
  isValidEmail,
  normalizeEmail,
  parseBirthDate,
  toE164,
} from './domain.util';

describe('domain.util', () => {
  const NOW = new Date('2026-12-06T12:00:00.000Z');

  describe('age', () => {
    it('exactly 18 today is adult', () => {
      expect(isAdult(new Date('2008-12-06T00:00:00.000Z'), NOW)).toBe(true);
    });
    it('one day short of 18 is underage', () => {
      expect(isAdult(new Date('2008-12-07T00:00:00.000Z'), NOW)).toBe(false);
    });
    it('future/high age is rejected', () => {
      expect(fullYearsBetween(new Date('1900-01-01T00:00:00.000Z'), NOW)).toBe(126);
      expect(isAdult(new Date('1900-01-01T00:00:00.000Z'), NOW)).toBe(false);
    });
  });

  describe('parseBirthDate', () => {
    it('accepts valid ISO date', () => {
      expect(parseBirthDate('1995-06-15')?.toISOString()).toBe('1995-06-15T00:00:00.000Z');
    });
    it('rejects impossible and free-form dates', () => {
      expect(parseBirthDate('1995-02-31')).toBeNull();
      expect(parseBirthDate('15.06.1995')).toBeNull();
    });
  });

  describe('phone', () => {
    it('normalizes RU 8-prefix to +7', () => {
      expect(toE164('8 (999) 123-45-67')).toBe('+79991234567');
    });
    it('keeps explicit + country code', () => {
      expect(toE164('+49 151 12345678')).toBe('+4915112345678');
    });
    it('rejects ambiguous numbers', () => {
      expect(toE164('12345')).toBeNull();
      expect(toE164('9991234567')).toBeNull();
    });
    it('canonical form is digits only, equal for 7/8 forms', () => {
      expect(canonicalPhone(toE164('89991234567')!)).toBe('79991234567');
      expect(canonicalPhone(toE164('+79991234567')!)).toBe('79991234567');
    });
  });

  describe('email', () => {
    it('normalizes case and spaces', () => {
      expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
    });
    it('validates basic shape', () => {
      expect(isValidEmail('a.b@c.ru')).toBe(true);
      expect(isValidEmail('a@b')).toBe(false);
    });
  });
});
