import { computeCompleteness } from './profile-completeness';

describe('computeCompleteness', () => {
  const empty = {
    interestsCount: 0,
    goalsCount: 0,
    photosCount: 0,
    hasMainPhoto: false,
    hasVideo: false,
  };

  it('empty profile is 0', () => {
    expect(computeCompleteness(empty)).toBe(0);
  });

  it('mandatory-ish fields only: name+city+short bio', () => {
    const score = computeCompleteness({
      ...empty,
      displayName: 'Анна',
      cityName: 'Москва',
      bio: 'Коротко о себе',
    });
    expect(score).toBe(8 + 8 + 6);
  });

  it('three photos + main photo add 36', () => {
    const score = computeCompleteness({ ...empty, photosCount: 3, hasMainPhoto: true });
    expect(score).toBe(30 + 6);
  });

  it('fully filled profile is 100', () => {
    const score = computeCompleteness({
      displayName: 'Анна',
      cityName: 'Москва',
      bio: 'Очень подробное описание себя и своих увлечений в нескольких словах',
      heightCm: 168,
      education: 'МГУ',
      work: 'Дизайнер',
      maritalStatus: 'SINGLE',
      interestsCount: 5,
      goalsCount: 1,
      photosCount: 4,
      hasMainPhoto: true,
      hasVideo: true,
    });
    expect(score).toBe(100);
  });

  it('never exceeds 100 or goes below 0', () => {
    const score = computeCompleteness({
      displayName: 'A',
      cityName: 'B',
      bio: 'x'.repeat(100),
      heightCm: 180,
      education: 'e',
      work: 'w',
      maritalStatus: 'SINGLE',
      interestsCount: 99,
      goalsCount: 99,
      photosCount: 99,
      hasMainPhoto: true,
      hasVideo: true,
    });
    expect(score).toBe(100);
    expect(computeCompleteness(empty)).toBeGreaterThanOrEqual(0);
  });
});
