import { distanceKm, roundDistance } from "../../common/utils/profile.util";

export interface CandidateInput {
  profileId: string;
  birthDate: Date | null;
  gender: "MALE" | "FEMALE";
  latitude: number | null;
  longitude: number | null;
  cityNormalized: string | null;
  isVerified: boolean;
  lastActiveAt: Date;
  interestCodes: string[];
  goalCodes: string[];
  completeness: number;
  photoCount: number;
}

export interface ViewerContext {
  profileId: string;
  gender: "MALE" | "FEMALE";
  latitude: number | null;
  longitude: number | null;
  cityNormalized: string | null;
  interestCodes: string[];
  goalCodes: string[];
  /** Кого лайкнул зритель — для «взаимности предпочтений» и взаимных лайков. */
  likedProfileIds: Set<string>;
  /** Кто лайкнул зрителя. */
  likedByProfileIds: Set<string>;
}

export interface RankedCandidate extends CandidateInput {
  distanceKm: number | null;
  score: number;
  scoreParts: Record<string, number>;
  mutualLike: boolean;
}

/**
 * Веса balanced-ранжирования (ТЗ: расстояние, совместимость, активность, интересы,
 * цели, взаимность предпочтений). Веса зафиксированы здесь и вынесены в
 * PROJECT_STATUS как автономный dev-дефолт до согласования продуктовых значений.
 */
export const RANKING_WEIGHTS = {
  distance: 30,
  interests: 20,
  goals: 15,
  activity: 15,
  mutualPreference: 10,
  profileQuality: 10,
} as const;

const ACTIVITY_HALF_LIFE_HOURS = 72;

function activityScore(lastActiveAt: Date, now: Date): number {
  const hours = Math.max(
    0,
    (now.getTime() - lastActiveAt.getTime()) / 3_600_000,
  );
  // Экспоненциальное затухание: свежие намного выше.
  return Math.exp(-hours / ACTIVITY_HALF_LIFE_HOURS);
}

function jaccard(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter += 1;
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * Ранжирование: детерминированное на сервере, без точных координат в выдаче.
 * Расстояние нормируется по радиусу: внутри радиуса — линейно, вне — 0 (кандидат уже отфильтрован).
 */
export function scoreCandidate(
  c: CandidateInput,
  viewer: ViewerContext,
  radiusKm: number,
  now = new Date(),
): RankedCandidate {
  let distance: number | null = null;
  if (
    viewer.latitude != null &&
    viewer.longitude != null &&
    c.latitude != null &&
    c.longitude != null
  ) {
    distance = distanceKm(
      viewer.latitude,
      viewer.longitude,
      c.latitude,
      c.longitude,
    );
  }
  const distancePart =
    distance == null
      ? c.cityNormalized && c.cityNormalized === viewer.cityNormalized
        ? 0.6
        : 0.2
      : Math.max(0, 1 - distance / Math.max(radiusKm, 1));

  const interestsPart = jaccard(c.interestCodes, viewer.interestCodes);
  const goalsPart = jaccard(c.goalCodes, viewer.goalCodes);
  const activityPart = activityScore(c.lastActiveAt, now);
  // Взаимность: лайк в обе стороны / лайк кандидата зрителю / лайк зрителя кандидату.
  const mutualLike =
    viewer.likedByProfileIds.has(c.profileId) &&
    viewer.likedProfileIds.has(c.profileId);
  const mutualPart = mutualLike
    ? 1
    : viewer.likedByProfileIds.has(c.profileId) ||
        viewer.likedProfileIds.has(c.profileId)
      ? 0.5
      : 0;
  // Качество анкеты — мягкий сигнал: заполненность + наличие фото + верификация.
  const qualityPart =
    Math.min(1, c.completeness / 100) * 0.5 +
    (c.photoCount > 0 ? 0.3 : 0) +
    (c.isVerified ? 0.2 : 0);

  const scoreParts = {
    distance: RANKING_WEIGHTS.distance * distancePart,
    interests: RANKING_WEIGHTS.interests * interestsPart,
    goals: RANKING_WEIGHTS.goals * goalsPart,
    activity: RANKING_WEIGHTS.activity * activityPart,
    mutualPreference: RANKING_WEIGHTS.mutualPreference * mutualPart,
    profileQuality: RANKING_WEIGHTS.profileQuality * qualityPart,
  };
  const score = Object.values(scoreParts).reduce((a, b) => a + b, 0);

  return {
    ...c,
    distanceKm: distance == null ? null : roundDistance(distance),
    score: Math.round(score * 100) / 100,
    scoreParts,
    mutualLike,
  };
}

export function rankCandidates(
  candidates: CandidateInput[],
  viewer: ViewerContext,
  radiusKm: number,
  now = new Date(),
): RankedCandidate[] {
  return (
    candidates
      .map((c) => scoreCandidate(c, viewer, radiusKm, now))
      // Тай-брейк по id — стабильный порядок выдачи между запросами.
      .sort(
        (a, b) => b.score - a.score || a.profileId.localeCompare(b.profileId),
      )
  );
}
