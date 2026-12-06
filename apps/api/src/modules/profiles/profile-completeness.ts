export interface CompletenessInput {
  displayName?: string | null;
  bio?: string | null;
  cityName?: string | null;
  heightCm?: number | null;
  education?: string | null;
  work?: string | null;
  maritalStatus?: string | null;
  interestsCount: number;
  goalsCount: number;
  photosCount: number;
  hasMainPhoto: boolean;
  hasVideo: boolean;
}

/**
 * Вес полей в % заполнения профиля. Сумма весов = 100.
 * Фото — главный сигнал (30%), обязательные для анкеты — имя/город/о себе.
 */
const WEIGHTS = {
  displayName: 8,
  cityName: 8,
  bio: 12,
  photos: 30, // 10% за первое фото, до 30% за три и более
  mainPhoto: 6,
  interests: 12,
  goals: 8,
  heightCm: 4,
  education: 3,
  work: 3,
  maritalStatus: 3,
  video: 3,
} as const;

export function computeCompleteness(input: CompletenessInput): number {
  let score = 0;
  if (input.displayName?.trim()) score += WEIGHTS.displayName;
  if (input.cityName?.trim()) score += WEIGHTS.cityName;
  if (input.bio?.trim() && input.bio.trim().length >= 30) score += WEIGHTS.bio;
  else if (input.bio?.trim()) score += Math.round(WEIGHTS.bio / 2);
  if (input.photosCount >= 3) score += WEIGHTS.photos;
  else if (input.photosCount === 2) score += Math.round((WEIGHTS.photos * 2) / 3);
  else if (input.photosCount === 1) score += Math.round(WEIGHTS.photos / 3);
  if (input.hasMainPhoto && input.photosCount > 0) score += WEIGHTS.mainPhoto;
  if (input.interestsCount >= 3) score += WEIGHTS.interests;
  else if (input.interestsCount > 0) score += Math.round((WEIGHTS.interests * input.interestsCount) / 3);
  if (input.goalsCount > 0) score += WEIGHTS.goals;
  if (input.heightCm) score += WEIGHTS.heightCm;
  if (input.education?.trim()) score += WEIGHTS.education;
  if (input.work?.trim()) score += WEIGHTS.work;
  if (input.maritalStatus) score += WEIGHTS.maritalStatus;
  if (input.hasVideo) score += WEIGHTS.video;
  return Math.max(0, Math.min(100, Math.round(score)));
}
