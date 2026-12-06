import { normalizePhone, randomToken, sha256Hex } from './hash.util';

describe('hash.util', () => {
  it('sha256Hex is deterministic and hex', () => {
    expect(sha256Hex('abc')).toBe(sha256Hex('abc'));
    expect(sha256Hex('abc')).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex('abc')).not.toBe(sha256Hex('abd'));
  });

  it('randomToken produces different url-safe values', () => {
    const a = randomToken();
    const b = randomToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('normalizePhone keeps leading + and digits only', () => {
    expect(normalizePhone('+7 (900) 123-45-67')).toBe('+79001234567');
    expect(normalizePhone('79001234567')).toBe('79001234567');
    expect(normalizePhone('')).toBe('');
  });
});
