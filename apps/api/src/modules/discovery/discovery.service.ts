import { Injectable, Logger } from "@nestjs/common";
import {
  AccountStatus,
  GenderPreference,
  ProfileViewSource,
} from "@prisma/client";
import { AuditService } from "../../common/audit/audit.service";
import {
  ErrorCodes,
  badRequest,
  forbidden,
  notFound,
} from "../../common/errors/app-error";
import {
  ageFromBirthDate,
  distanceKm,
  normalizeCity,
  roundDistance,
  zodiacFromBirthDate,
} from "../../common/utils/profile.util";
import { PrismaService } from "../../prisma/prisma.service";
import { DiscoveryQueryDto } from "./dto/discovery.dto";
import {
  CandidateInput,
  rankCandidates,
  RankedCandidate,
  ViewerContext,
} from "./ranking";

/** Q8 (автономный dev-дефолт): старт 25 км, ×2 до 200 км при <10 анкетах, возврат к пропущенным за 7 дней. */
export const START_RADIUS_KM = 25;
export const MAX_RADIUS_KM = 200;
export const MIN_CANDIDATES_BEFORE_EXPAND = 10;
export const SKIP_RESTORE_WINDOW_DAYS = 7;
/** «Онлайн» — активность за последние 10 минут. */
export const ONLINE_WINDOW_MIN = 10;

export interface FeedCard {
  profileId: string;
  displayName: string;
  age: number | null;
  gender: "MALE" | "FEMALE";
  cityName: string | null;
  bio: string | null;
  heightCm: number | null;
  education: string | null;
  work: string | null;
  maritalStatus: string | null;
  zodiac: string | null;
  isVerified: boolean;
  completeness: number;
  /** Примерное (округлённое) расстояние; точные координаты не отдаются. */
  distanceKm: number | null;
  isOnline: boolean;
  mainPhotoId: string | null;
  photoIds: string[];
  interests: string[];
  goals: string[];
  score?: number;
}

export interface FeedResponse {
  items: FeedCard[];
  nextCursor: string | null;
  radiusKm: number;
  radiusExpanded: boolean;
  /** Сообщение-пояснение для блока «мало анкет — расширили радиус», показывается клиенту. */
  notice: string | null;
  skippedCount: number;
}

@Injectable()
export class DiscoveryService {
  private readonly logger = new Logger(DiscoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async viewerContext(userId: string): Promise<{
    profileId: string;
    ctx: ViewerContext;
    pref: {
      maxDistanceKm: number | null;
      lookingForGender: GenderPreference;
      minAge: number | null;
      maxAge: number | null;
      cityNormalized: string | null;
      onlineOnly: boolean;
      verifiedOnly: boolean;
      hasPhotoOnly: boolean;
    };
  }> {
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      include: {
        location: true,
        interests: { include: { interest: true } },
        goals: { include: { goal: true } },
        preferences: {
          include: {
            interests: { include: { interest: true } },
            goals: { include: { goal: true } },
          },
        },
      },
    });
    if (!profile)
      throw badRequest("Сначала заполните анкету", ErrorCodes.VALIDATION);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });

    const likedByMe = await this.prisma.like.findMany({
      where: { fromProfileId: profile.id, status: "ACTIVE" },
      select: { toProfileId: true },
    });
    const likedMe = await this.prisma.like.findMany({
      where: { toProfileId: profile.id, status: "ACTIVE" },
      select: { fromProfileId: true },
    });

    const ctx: ViewerContext = {
      profileId: profile.id,
      gender: profile.gender,
      latitude: profile.location ? Number(profile.location.latitude) : null,
      longitude: profile.location ? Number(profile.location.longitude) : null,
      cityNormalized: profile.cityNormalized,
      interestCodes: profile.interests.map((i) => i.interest.code),
      goalCodes: profile.goals.map((g) => g.goal.code),
      likedProfileIds: new Set(likedByMe.map((l) => l.toProfileId)),
      likedByProfileIds: new Set(likedMe.map((l) => l.fromProfileId)),
    };
    void user;
    const pref = {
      maxDistanceKm: profile.preferences?.maxDistanceKm ?? null,
      lookingForGender:
        profile.preferences?.lookingForGender ?? ("ANY" as GenderPreference),
      minAge: profile.preferences?.minAge ?? 18,
      maxAge: profile.preferences?.maxAge ?? 99,
      cityNormalized: profile.preferences?.cityNormalized ?? null,
      onlineOnly: profile.preferences?.onlineOnly ?? false,
      verifiedOnly: profile.preferences?.verifiedOnly ?? false,
      hasPhotoOnly: profile.preferences?.hasPhotoOnly ?? false,
    };
    return { profileId: profile.id, ctx, pref };
  }

  /**
   * Лента знакомств.
   * Пайплайн: SQL-префильтр (активные, не я, не заблокированные, пол/возраст/город/онлайн/верификация/фото)
   * → приватный расчёт расстояния по координатам → balanced-ранжирование → пагинация по курсору.
   * Просмотренные карточки не показываются заново; пропущенные — до 7 дней (кнопка возврата).
   */
  async feed(userId: string, dto: DiscoveryQueryDto): Promise<FeedResponse> {
    const { profileId, ctx, pref } = await this.viewerContext(userId);
    const now = new Date();
    const onlineSince = new Date(now.getTime() - ONLINE_WINDOW_MIN * 60_000);
    const skipSince = new Date(
      now.getTime() - SKIP_RESTORE_WINDOW_DAYS * 24 * 3600_000,
    );

    const genderFilter: GenderPreference = dto.gender ?? pref.lookingForGender;
    const minAge = dto.minAge ?? pref.minAge ?? 18;
    const maxAge = dto.maxAge ?? pref.maxAge ?? 99;
    if (minAge > maxAge)
      throw badRequest("minAge больше maxAge", ErrorCodes.VALIDATION);
    // Дата рождения для возрастного окна: birthDate ∈ (now-maxAge-1, now-minAge]
    const birthUpper = new Date(
      Date.UTC(
        now.getUTCFullYear() - minAge,
        now.getUTCMonth(),
        now.getUTCDate() + 1,
      ),
    );
    void birthUpper;
    const oldestBirth = new Date(
      Date.UTC(
        now.getUTCFullYear() - maxAge - 1,
        now.getUTCMonth(),
        now.getUTCDate(),
      ),
    );
    const youngestBirth = new Date(
      Date.UTC(
        now.getUTCFullYear() - minAge,
        now.getUTCMonth(),
        now.getUTCDate(),
      ),
    );

    const blockedLinks = await this.prisma.block.findMany({
      where: {
        OR: [{ blockerProfileId: profileId }, { blockedProfileId: profileId }],
      },
      select: { blockerProfileId: true, blockedProfileId: true },
    });
    const excluded = new Set<string>();
    for (const b of blockedLinks) {
      excluded.add(
        b.blockerProfileId === profileId
          ? b.blockedProfileId
          : b.blockerProfileId,
      );
    }

    // Просмотренные (в ленте) и активно пропущенные (7 дней) исключаются.
    const [viewedRows, skippedRows] = await Promise.all([
      this.prisma.profileView.findMany({
        where: { viewerProfileId: profileId, source: "DISCOVERY" },
        select: { viewedProfileId: true },
      }),
      this.prisma.discoverySkip.findMany({
        where: { profileId, createdAt: { gte: skipSince } },
        select: { targetProfileId: true },
      }),
    ]);
    for (const v of viewedRows) excluded.add(v.viewedProfileId);
    const skippedActive = new Set(skippedRows.map((s) => s.targetProfileId));
    for (const s of skippedActive) excluded.add(s);

    const where = {
      userId: { not: userId },
      isPaused: false,
      gender: genderFilter === "ANY" ? undefined : genderFilter,
      user: {
        status: AccountStatus.ACTIVE,
        birthDate: { not: null, lte: youngestBirth, gte: oldestBirth },
      },
      ...(dto.city ? { cityNormalized: normalizeCity(dto.city) } : {}),
      ...((dto.onlineOnly ?? pref.onlineOnly)
        ? { lastActiveAt: { gte: onlineSince } }
        : {}),
      ...((dto.verifiedOnly ?? pref.verifiedOnly) ? { isVerified: true } : {}),
    };

    const rows = await this.prisma.profile.findMany({
      where,
      include: {
        user: {
          select: {
            birthDate: true,
            privacySettings: { select: { visibility: true } },
          },
        },
        location: true,
        photos: { orderBy: { sortOrder: "asc" }, select: { id: true } },
        interests: { include: { interest: true } },
        goals: { include: { goal: true } },
      },
      // Грубый верхний предел выборки: ранжирование и пагинация — на сервере, в памяти.
      // При росте базы — вынести расчёт в materialized-таблицу/предвычисления (Этап 13).
      take: 400,
    });

    const wantPhoto = dto.hasPhotoOnly ?? pref.hasPhotoOnly;
    const candidates: CandidateInput[] = [];
    for (const r of rows) {
      if (excluded.has(r.id)) continue;
      // Приватность: анкета со скрытой видимостью не попадает в ленту.
      if (r.user.privacySettings?.visibility === "HIDDEN") continue;
      if (wantPhoto && r.photos.length === 0) continue;
      if (dto.interests && dto.interests.length > 0) {
        const codes = new Set(r.interests.map((i) => i.interest.code));
        if (!dto.interests.some((c) => codes.has(c))) continue;
      }
      if (dto.goals && dto.goals.length > 0) {
        const codes = new Set(r.goals.map((g) => g.goal.code));
        if (!dto.goals.some((c) => codes.has(c))) continue;
      }
      candidates.push({
        profileId: r.id,
        birthDate: r.user.birthDate,
        gender: r.gender,
        latitude: r.location ? Number(r.location.latitude) : null,
        longitude: r.location ? Number(r.location.longitude) : null,
        cityNormalized: r.cityNormalized,
        isVerified: r.isVerified,
        lastActiveAt: r.lastActiveAt,
        interestCodes: r.interests.map((i) => i.interest.code),
        goalCodes: r.goals.map((g) => g.goal.code),
        completeness: r.completeness,
        photoCount: r.photos.length,
      });
    }

    // Радиус: старт 25 км; если анкет в радиусе < 10 — ×2 до 200 км с уведомлением клиенту.
    const requestedRadius =
      dto.maxDistanceKm ?? pref.maxDistanceKm ?? START_RADIUS_KM;
    let radiusKm = Math.min(requestedRadius, MAX_RADIUS_KM);
    const countWithin = (rk: number) =>
      candidates.filter((c) => {
        if (
          ctx.latitude == null ||
          ctx.longitude == null ||
          c.latitude == null ||
          c.longitude == null
        ) {
          // Без координат — считаем кандидата по городу (совпадение города = внутри радиуса).
          return (
            c.cityNormalized != null &&
            c.cityNormalized ===
              (dto.city ? normalizeCity(dto.city) : ctx.cityNormalized)
          );
        }
        return (
          distanceKm(
            ctx.latitude!,
            ctx.longitude!,
            c.latitude!,
            c.longitude!,
          ) <= rk
        );
      }).length;

    let expanded = false;
    let notice: string | null = null;
    if (!dto.maxDistanceKm) {
      let within = countWithin(radiusKm);
      while (
        within < MIN_CANDIDATES_BEFORE_EXPAND &&
        radiusKm < MAX_RADIUS_KM
      ) {
        radiusKm = Math.min(radiusKm * 2, MAX_RADIUS_KM);
        expanded = true;
        within = countWithin(radiusKm);
      }
      if (expanded) {
        notice = `Мало анкет рядом — радиус поиска расширен до ${radiusKm} км. Вы можете сузить его в фильтрах.`;
      }
    }

    // Правило: явный фильтр по городу заменяет радиус (город важнее расстояния),
    // если клиент не задал maxDistanceKm явно — тогда действуют оба ограничения.
    const cityOnlySearch = Boolean(dto.city) && dto.maxDistanceKm === undefined;
    const withinRadius = cityOnlySearch
      ? candidates
      : candidates.filter((c) => {
          if (
            !ctx.latitude ||
            !ctx.longitude ||
            c.latitude == null ||
            c.longitude == null
          ) {
            return (
              c.cityNormalized != null &&
              c.cityNormalized === ctx.cityNormalized
            );
          }
          return (
            distanceKm(ctx.latitude, ctx.longitude, c.latitude, c.longitude) <=
            radiusKm
          );
        });

    const ranked = rankCandidates(withinRadius, ctx, radiusKm, now);
    const startIndex = dto.cursor
      ? Math.max(0, ranked.findIndex((r) => r.profileId === dto.cursor) + 1)
      : 0;
    const limit = dto.limit ?? 20;
    const page = ranked.slice(startIndex, startIndex + limit);
    const nextCursor =
      startIndex + limit < ranked.length
        ? (page[page.length - 1]?.profileId ?? null)
        : null;

    const byId = new Map(rows.map((r) => [r.id, r]));
    const items: FeedCard[] = page.map((r) => {
      const row = byId.get(r.profileId)!;
      return this.toCard(
        {
          ...row,
          latitude: row.location ? Number(row.location.latitude) : null,
          longitude: row.location ? Number(row.location.longitude) : null,
        },
        now,
        { latitude: ctx.latitude, longitude: ctx.longitude },
        r.distanceKm,
        r.score,
      );
    });

    // Просмотры фиксируются при отдаче карточек (отдельная модель ProfileView, не смешиваем со свайпами).
    if (items.length > 0) {
      await this.prisma.profileView.createMany({
        data: items.map((it) => ({
          viewerProfileId: profileId,
          viewedProfileId: it.profileId,
          source: ProfileViewSource.DISCOVERY,
        })),
      });
    }

    return {
      items,
      nextCursor,
      radiusKm,
      radiusExpanded: expanded,
      notice,
      skippedCount: skippedActive.size,
    };
  }

  /** Карточка полной анкеты по id — без телефона/email/точных координат. */
  async profileCard(
    userId: string,
    targetProfileId: string,
  ): Promise<FeedCard> {
    const { profileId, ctx } = await this.viewerContext(userId);
    const row = await this.prisma.profile.findUnique({
      where: { id: targetProfileId },
      include: {
        user: {
          select: {
            birthDate: true,
            status: true,
            privacySettings: {
              select: {
                visibility: true,
                showDistance: true,
                showOnline: true,
              },
            },
          },
        },
        location: true,
        photos: { orderBy: { sortOrder: "asc" }, select: { id: true } },
        interests: { include: { interest: true } },
        goals: { include: { goal: true } },
      },
    });
    if (!row || row.user.status !== AccountStatus.ACTIVE || row.isPaused)
      throw notFound("Анкета");
    const blocked = await this.prisma.block.findFirst({
      where: {
        OR: [
          { blockerProfileId: profileId, blockedProfileId: targetProfileId },
          { blockerProfileId: targetProfileId, blockedProfileId: profileId },
        ],
      },
    });
    if (blocked) throw notFound("Анкета");
    // Скрытая анкета не открывается по прямой ссылке другими пользователями.
    if (row.user.privacySettings?.visibility === "HIDDEN")
      throw notFound("Анкета");
    const card = this.toCard(
      {
        ...row!,
        latitude: row!.location ? Number(row!.location.latitude) : null,
        longitude: row!.location ? Number(row!.location.longitude) : null,
      },
      new Date(),
      { latitude: ctx.latitude, longitude: ctx.longitude },
    );
    // Приватность цели: скрываем расстояние/онлайн, если владелец анкеты так решил.
    if (row.user.privacySettings?.showDistance === false) {
      card.distanceKm = null;
    }
    if (row.user.privacySettings?.showOnline === false) {
      card.isOnline = false;
    }
    // Просмотр по открытию профиля фиксируется отдельно от выдачи.
    await this.prisma.profileView
      .create({
        data: {
          viewerProfileId: profileId,
          viewedProfileId: targetProfileId,
          source: ProfileViewSource.PROFILE_OPEN,
        },
      })
      .catch(() => undefined);
    return card;
  }

  /** Пропуск (свайп влево/дизлайк): скрывает анкету на 7 дней. */
  async skip(
    userId: string,
    targetProfileId: string,
  ): Promise<{ skipped: boolean }> {
    const { profileId } = await this.viewerContext(userId);
    if (targetProfileId === profileId)
      throw badRequest(
        "Нельзя пропустить собственную анкету",
        ErrorCodes.VALIDATION,
      );
    const target = await this.prisma.profile.findUnique({
      where: { id: targetProfileId },
      select: { id: true },
    });
    if (!target) throw notFound("Анкета");
    await this.prisma.discoverySkip.upsert({
      where: { profileId_targetProfileId: { profileId, targetProfileId } },
      create: { profileId, targetProfileId },
      update: { createdAt: new Date() },
    });
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: "discovery.skip",
      targetType: "profile",
      targetId: targetProfileId,
    });
    return { skipped: true };
  }

  /** Возврат к пропущенным: снимаем пропуски младше 7 дней (доступно из ленты/истории). */
  async restoreSkipped(userId: string): Promise<{ restored: number }> {
    const { profileId } = await this.viewerContext(userId);
    const since = new Date(
      Date.now() - SKIP_RESTORE_WINDOW_DAYS * 24 * 3600_000,
    );
    const res = await this.prisma.discoverySkip.deleteMany({
      where: { profileId, createdAt: { gte: since } },
    });
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: "discovery.skip_restored",
      metadata: { count: res.count },
    });
    return { restored: res.count };
  }

  /** Явная фиксация просмотра анкеты (открытие по тапу). */
  async trackView(
    userId: string,
    targetProfileId: string,
    source: ProfileViewSource = "PROFILE_OPEN",
  ): Promise<void> {
    const { profileId } = await this.viewerContext(userId);
    if (profileId === targetProfileId) return;
    const exists = await this.prisma.profile.findUnique({
      where: { id: targetProfileId },
      select: { id: true },
    });
    if (!exists) throw notFound("Анкета");
    await this.prisma.profileView.create({
      data: {
        viewerProfileId: profileId,
        viewedProfileId: targetProfileId,
        source,
      },
    });
  }

  private toCard(
    row: {
      id: string;
      displayName: string;
      gender: "MALE" | "FEMALE";
      cityName: string | null;
      bio: string | null;
      heightCm: number | null;
      education: string | null;
      work: string | null;
      maritalStatus: string | null;
      zodiacCode: string | null;
      isVerified: boolean;
      completeness: number;
      mainPhotoId: string | null;
      lastActiveAt: Date;
      latitude: number | null;
      longitude: number | null;
      photos: { id: string }[];
      interests: { interest: { code: string } }[];
      goals: { goal: { code: string } }[];
      user: { birthDate: Date | null };
    },
    now: Date,
    viewer: { latitude: number | null; longitude: number | null } | null,
    overrideDistanceKm?: number | null,
    score?: number,
  ): FeedCard {
    let distance: number | null = null;
    if (overrideDistanceKm !== undefined) {
      distance = overrideDistanceKm;
    } else if (
      viewer &&
      viewer.latitude != null &&
      viewer.longitude != null &&
      row.latitude != null &&
      row.longitude != null
    ) {
      distance = roundDistance(
        distanceKm(
          viewer.latitude,
          viewer.longitude,
          row.latitude,
          row.longitude,
        ),
      );
    }
    return {
      profileId: row.id,
      displayName: row.displayName,
      age: ageFromBirthDate(row.user.birthDate, now),
      gender: row.gender,
      cityName: row.cityName,
      bio: row.bio,
      heightCm: row.heightCm,
      education: row.education,
      work: row.work,
      maritalStatus: row.maritalStatus,
      zodiac:
        row.zodiacCode ??
        (row.user.birthDate ? zodiacFromBirthDate(row.user.birthDate) : null),
      isVerified: row.isVerified,
      completeness: row.completeness,
      distanceKm: distance,
      isOnline:
        row.lastActiveAt.getTime() >=
        now.getTime() - ONLINE_WINDOW_MIN * 60_000,
      mainPhotoId: row.mainPhotoId,
      photoIds: row.photos.map((p) => p.id),
      interests: row.interests.map((i) => i.interest.code),
      goals: row.goals.map((g) => g.goal.code),
      ...(score !== undefined ? { score } : {}),
    };
  }

  /** Проверка: пользователь не заблокирован.
   * (Заблокированные и так не проходят SQL-фильтр по status, этот хелпер — для явных проверок.) */
  assertNotBlocked(status: AccountStatus): void {
    if (status === AccountStatus.BLOCKED)
      throw forbidden("Аккаунт заблокирован", ErrorCodes.ACCOUNT_BLOCKED);
  }
}
