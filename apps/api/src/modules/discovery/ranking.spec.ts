import {
  scoreCandidate,
  rankCandidates,
  ViewerContext,
  CandidateInput,
} from "./ranking";

const NOW = new Date("2026-12-06T12:00:00Z");

const viewer: ViewerContext = {
  profileId: "viewer",
  gender: "MALE",
  latitude: 55.7558,
  longitude: 37.6173,
  cityNormalized: "москва",
  interestCodes: ["sport", "travel", "music"],
  goalCodes: ["SERIOUS_RELATIONSHIP"],
  likedProfileIds: new Set(["liked-me"]),
  likedByProfileIds: new Set(["liked-me"]),
};

const base = (over: Partial<CandidateInput>): CandidateInput => ({
  profileId: "c1",
  birthDate: new Date("1995-01-01"),
  gender: "FEMALE",
  latitude: 55.76,
  longitude: 37.62,
  cityNormalized: "москва",
  isVerified: false,
  lastActiveAt: NOW,
  interestCodes: [],
  goalCodes: [],
  completeness: 50,
  photoCount: 1,
  ...over,
});

describe("ranking", () => {
  it("closer + more active + more compatible candidate scores higher", () => {
    const near = scoreCandidate(
      base({
        profileId: "near",
        interestCodes: ["sport", "travel"],
        goalCodes: ["SERIOUS_RELATIONSHIP"],
      }),
      viewer,
      25,
      NOW,
    );
    const far = scoreCandidate(
      base({
        profileId: "far",
        latitude: 56.3,
        longitude: 38.5,
        interestCodes: [],
        goalCodes: [],
        lastActiveAt: new Date("2026-11-01T12:00:00Z"),
      }),
      viewer,
      25,
      NOW,
    );
    expect(near.score).toBeGreaterThan(far.score);
    expect(near.distanceKm).not.toBeNull();
    expect(near.distanceKm!).toBeLessThan(5);
  });

  it("mutual likes boost the score", () => {
    const mutual = scoreCandidate(
      base({ profileId: "liked-me" }),
      viewer,
      25,
      NOW,
    );
    const cold = scoreCandidate(
      base({ profileId: "stranger" }),
      viewer,
      25,
      NOW,
    );
    expect(mutual.score).toBeGreaterThan(cold.score);
    expect(mutual.mutualLike).toBe(true);
    expect(cold.mutualLike).toBe(false);
  });

  it("distance values are rounded, never raw", () => {
    const c = scoreCandidate(
      base({ latitude: 55.9, longitude: 37.9 }),
      viewer,
      100,
      NOW,
    );
    // 55.9/37.9 ≈ 25 km; округление до 5 км в диапазоне 10..50.
    expect([20, 25, 30]).toContain(c.distanceKm!);
  });

  it("stable deterministic order with tie-break by id", () => {
    const a = base({ profileId: "aaa" });
    const b = base({ profileId: "bbb" });
    const ranked = rankCandidates([b, a], viewer, 25, NOW);
    expect(ranked.map((r) => r.profileId)).toEqual(["aaa", "bbb"]);
  });

  it("candidate without location gets city-based partial distance score", () => {
    const noLoc = scoreCandidate(
      base({ profileId: "noloc", latitude: null, longitude: null }),
      viewer,
      25,
      NOW,
    );
    expect(noLoc.distanceKm).toBeNull();
    expect(noLoc.scoreParts.distance).toBeCloseTo(18, 5); // 0.6 * 30
  });
});
