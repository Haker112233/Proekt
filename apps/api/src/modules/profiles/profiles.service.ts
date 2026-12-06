import { Injectable, Logger } from '@nestjs/common';
import { AccountStatus, DocumentType, Gender, Profile, User } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { ErrorCodes, badRequest, forbidden, notFound } from '../../common/errors/app-error';
import { ageFromBirthDate, normalizeCity, zodiacFromBirthDate } from '../../common/utils/profile.util';
import { PrismaService } from '../../prisma/prisma.service';
import { DOCUMENT_VERSIONS } from '../auth/account.service';
import { computeCompleteness } from './profile-completeness';
import { UpdateLocationDto, UpdatePreferencesDto, UpdateProfileDto } from './dto/profile.dto';

/** Минимальные данные для анкеты: имя + пол + город. */
export const MIN_PROFILE_FIELDS = ['displayName', 'gender', 'cityName'] as const;

export interface PublicProfileCard {
  profileId: string;
  displayName: string;
  age: number | null;
  gender: Gender;
  cityName: string | null;
  bio: string | null;
  heightCm: number | null;
  education: string | null;
  work: string | null;
  maritalStatus: string | null;
  zodiac: string | null;
  isVerified: boolean;
  mainPhotoUrl: string | null;
  completeness: number;
  interests: string[];
  goals: string[];
  /** Примерное расстояние, округлённое; null если нет координат/разрешения. */
  distanceKm: number | null;
  isPaused: boolean;
}

@Injectable()
export class ProfilesService {
  private readonly logger = new Logger(ProfilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Профиль текущего пользователя; до первого сохранения анкеты — 404. */
  async getMyProfile(userId: string): Promise<Profile> {
    const profile = await this.prisma.profile.findUnique({ where: { userId } });
    if (!profile) throw notFound('Профиль');
    return profile;
  }

  /**
   * Пол в схеме — обязательный enum без «не выбрано». Профиль создаётся в статусе
   * черновика и не публикуется до явного выбора пола в PATCH /profiles/me.
   * Дефолт MALE здесь — техническая заглушка НЕДОПУСТИМА; вместо неё профиль создаётся
   * только вместе с первым пакетом данных, где gender передан явно.
   */

  /** Обновление анкеты: черновые поля + пересчёт заполненности и зодиака. */
  async updateMyProfile(user: User, dto: UpdateProfileDto): Promise<Profile> {
    const existing = await this.prisma.profile.findUnique({ where: { userId: user.id } });
    if (!existing) {
      // Без явного gender анкета не создаётся: технический дефолт пола не подставляем.
      if (!dto.gender) {
        throw badRequest('Укажите пол (gender) при первом сохранении анкеты', ErrorCodes.VALIDATION);
      }
    }
    const profile = existing
      ? await this.prisma.profile.update({
          where: { id: existing.id },
          data: {
            ...(dto.displayName !== undefined ? { displayName: dto.displayName.trim() } : {}),
            ...(dto.gender ? { gender: dto.gender } : {}),
            ...(dto.bio !== undefined ? { bio: dto.bio.trim() || null } : {}),
            ...(dto.cityName !== undefined
              ? { cityName: dto.cityName?.trim() ?? null, cityNormalized: dto.cityName ? normalizeCity(dto.cityName) : null }
              : {}),
            ...(dto.heightCm !== undefined ? { heightCm: dto.heightCm } : {}),
            ...(dto.education !== undefined ? { education: dto.education?.trim() || null } : {}),
            ...(dto.work !== undefined ? { work: dto.work?.trim() || null } : {}),
            ...(dto.maritalStatus !== undefined ? { maritalStatus: dto.maritalStatus } : {}),
          },
        })
      : await this.prisma.profile.create({
          data: {
            userId: user.id,
            displayName: dto.displayName?.trim() ?? '',
            gender: dto.gender as Gender,
            bio: dto.bio?.trim() || null,
            cityName: dto.cityName?.trim() ?? null,
            cityNormalized: dto.cityName ? normalizeCity(dto.cityName) : null,
            heightCm: dto.heightCm ?? null,
            education: dto.education?.trim() || null,
            work: dto.work?.trim() || null,
            maritalStatus: dto.maritalStatus ?? null,
            zodiacCode: user.birthDate ? zodiacFromBirthDate(user.birthDate) : null,
          },
        });

    if (dto.interestCodes !== undefined) {
      await this.replaceInterests(profile.id, dto.interestCodes);
    }
    if (dto.goals !== undefined) {
      await this.replaceGoals(profile.id, dto.goals);
    }
    await this.recalculateCompleteness(profile.id);
    return this.getMyProfile(user.id);
  }

  private async replaceInterests(profileId: string, codes: string[]): Promise<void> {
    const unique = [...new Set(codes)];
    const interests = await this.prisma.interest.findMany({
      where: { code: { in: unique }, isActive: true },
      select: { id: true, code: true },
    });
    const unknown = unique.filter((c) => !interests.some((i) => i.code === c));
    if (unknown.length > 0) {
      throw badRequest(`Неизвестные интересы: ${unknown.join(', ')}`, ErrorCodes.VALIDATION);
    }
    await this.prisma.$transaction([
      this.prisma.profileInterest.deleteMany({ where: { profileId } }),
      this.prisma.profileInterest.createMany({
        data: interests.map((i) => ({ profileId, interestId: i.id })),
        skipDuplicates: true,
      }),
    ]);
  }

  private async replaceGoals(profileId: string, goals: string[]): Promise<void> {
    const unique = [...new Set(goals)];
    const found = await this.prisma.goal.findMany({ where: { code: { in: unique as never[] }, isActive: true }, select: { id: true, code: true } });
    const unknown = unique.filter((c) => !found.some((g) => g.code === c));
    if (unknown.length > 0) {
      throw badRequest(`Неизвестные цели: ${unknown.join(', ')}`, ErrorCodes.VALIDATION);
    }
    await this.prisma.$transaction([
      this.prisma.profileGoal.deleteMany({ where: { profileId } }),
      this.prisma.profileGoal.createMany({
        data: found.map((g) => ({ profileId, goalId: g.id })),
        skipDuplicates: true,
      }),
    ]);
  }

  /** Пересчёт % заполнения и сохранение. */
  async recalculateCompleteness(profileId: string): Promise<number> {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      include: {
        _count: { select: { photos: true, videos: true, interests: true, goals: true } },
      },
    });
    if (!profile) throw notFound('Профиль');
    const completeness = computeCompleteness({
      displayName: profile.displayName,
      bio: profile.bio,
      cityName: profile.cityName,
      heightCm: profile.heightCm,
      education: profile.education,
      work: profile.work,
      maritalStatus: profile.maritalStatus,
      interestsCount: profile._count.interests,
      goalsCount: profile._count.goals,
      photosCount: profile._count.photos,
      hasMainPhoto: Boolean(profile.mainPhotoId),
      hasVideo: profile._count.videos > 0,
    });
    await this.prisma.profile.update({ where: { id: profileId }, data: { completeness } });
    return completeness;
  }

  /** Гео: сохраняем координаты (private) + cityName; точные координаты наружу не отдаются. */
  async updateLocation(user: User, dto: UpdateLocationDto): Promise<void> {
    const profile = await this.getMyProfile(user.id);
    await this.prisma.profileLocation.upsert({
      where: { profileId: profile.id },
      create: { profileId: profile.id, latitude: dto.latitude, longitude: dto.longitude },
      update: { latitude: dto.latitude, longitude: dto.longitude, updatedAtLocation: new Date() },
    });
    await this.prisma.profile.update({ where: { id: profile.id }, data: { lastActiveAt: new Date() } });
  }

  /** Настройки фильтров знакомств (предпочтения) — отдельная модель. */
  async updatePreferences(user: User, dto: UpdatePreferencesDto): Promise<void> {
    const profile = await this.getMyProfile(user.id);
    if (dto.minAge && dto.maxAge && dto.minAge > dto.maxAge) {
      throw badRequest('Минимальный возраст больше максимального', ErrorCodes.VALIDATION);
    }
    await this.prisma.profilePreference.upsert({
      where: { profileId: profile.id },
      create: {
        profileId: profile.id,
        lookingForGender: dto.lookingForGender ?? 'ANY',
        minAge: dto.minAge ?? 18,
        maxAge: dto.maxAge ?? 99,
        maxDistanceKm: dto.maxDistanceKm ?? null,
        cityNormalized: dto.cityNormalized ? normalizeCity(dto.cityNormalized) : null,
        onlineOnly: dto.onlineOnly ?? false,
        verifiedOnly: dto.verifiedOnly ?? false,
        hasPhotoOnly: dto.hasPhotoOnly ?? false,
      },
      update: {
        ...(dto.lookingForGender !== undefined ? { lookingForGender: dto.lookingForGender } : {}),
        ...(dto.minAge !== undefined ? { minAge: dto.minAge } : {}),
        ...(dto.maxAge !== undefined ? { maxAge: dto.maxAge } : {}),
        ...(dto.maxDistanceKm !== undefined ? { maxDistanceKm: dto.maxDistanceKm } : {}),
        ...(dto.cityNormalized !== undefined
          ? { cityNormalized: dto.cityNormalized ? normalizeCity(dto.cityNormalized) : null }
          : {}),
        ...(dto.onlineOnly !== undefined ? { onlineOnly: dto.onlineOnly } : {}),
        ...(dto.verifiedOnly !== undefined ? { verifiedOnly: dto.verifiedOnly } : {}),
        ...(dto.hasPhotoOnly !== undefined ? { hasPhotoOnly: dto.hasPhotoOnly } : {}),
      },
    });
    const pref = await this.prisma.profilePreference.findUniqueOrThrow({ where: { profileId: profile.id } });
    if (dto.interestCodes !== undefined) {
      await this.prisma.profilePreferenceInterest.deleteMany({ where: { preferenceId: pref.id } });
      const interests = await this.prisma.interest.findMany({
        where: { code: { in: [...new Set(dto.interestCodes)] }, isActive: true },
        select: { id: true },
      });
      await this.prisma.profilePreferenceInterest.createMany({
        data: interests.map((i) => ({ preferenceId: pref.id, interestId: i.id })),
        skipDuplicates: true,
      });
    }
    if (dto.goals !== undefined) {
      await this.prisma.profilePreferenceGoal.deleteMany({ where: { preferenceId: pref.id } });
      const goals = await this.prisma.goal.findMany({
        where: { code: { in: [...new Set(dto.goals)] as never[] }, isActive: true },
        select: { id: true },
      });
      await this.prisma.profilePreferenceGoal.createMany({
        data: goals.map((g) => ({ preferenceId: pref.id, goalId: g.id })),
        skipDuplicates: true,
      });
    }
  }

  async setPaused(user: User, paused: boolean): Promise<Profile> {
    const profile = await this.getMyProfile(user.id);
    const updated = await this.prisma.profile.update({ where: { id: profile.id }, data: { isPaused: paused } });
    await this.audit.log({
      actorType: 'USER',
      actorId: user.id,
      action: paused ? 'profile.paused' : 'profile.resumed',
      targetType: 'profile',
      targetId: profile.id,
    });
    return updated;
  }

  /**
   * Публикация анкеты: только после принятия документов и заполнения обязательных полей.
   * До публикации профиль не участвует в выдаче знакомств (status PENDING_PROFILE).
   */
  async publish(user: User, consents: { terms: boolean; privacy: boolean; pdConsent: boolean; communityRules?: boolean }): Promise<Profile> {
    const profile = await this.getMyProfile(user.id);
    if (!consents.terms || !consents.privacy || !consents.pdConsent) {
      throw badRequest('Для публикации анкеты нужно принять документы', ErrorCodes.VALIDATION);
    }
    const missing: string[] = [];
    if (!profile.displayName?.trim()) missing.push('displayName');
    if (!profile.cityName?.trim()) missing.push('cityName');
    const photoCount = await this.prisma.profilePhoto.count({ where: { profileId: profile.id } });
    if (photoCount === 0) missing.push('photo');

    if (missing.length > 0) {
      throw badRequest(`Не заполнены обязательные поля: ${missing.join(', ')}`, ErrorCodes.VALIDATION);
    }
    await this.prisma.$transaction(async (tx) => {
      for (const documentType of ['TERMS', 'PRIVACY_POLICY', 'PD_CONSENT'] as DocumentType[]) {
        const version = DOCUMENT_VERSIONS[documentType];
        await tx.documentAcceptance.upsert({
          where: { userId_documentType_documentVersion: { userId: user.id, documentType, documentVersion: version } },
          create: { userId: user.id, documentType, documentVersion: version },
          update: {},
        });
      }
      if (consents.communityRules) {
        const version = DOCUMENT_VERSIONS.COMMUNITY_RULES;
        await tx.documentAcceptance.upsert({
          where: { userId_documentType_documentVersion: { userId: user.id, documentType: 'COMMUNITY_RULES', documentVersion: version } },
          create: { userId: user.id, documentType: 'COMMUNITY_RULES', documentVersion: version },
          update: {},
        });
      }
      await tx.user.update({ where: { id: user.id }, data: { status: AccountStatus.ACTIVE } });
      await tx.registrationProgress.updateMany({ where: { userId: user.id }, data: { currentStep: 'DONE', completedAt: new Date() } });
      await tx.profile.update({ where: { id: profile.id }, data: { lastActiveAt: new Date() } });
    });
    await this.audit.log({ actorType: 'USER', actorId: user.id, action: 'profile.published', targetType: 'profile', targetId: profile.id });
    return this.getMyProfile(user.id);
  }

  /** Справочники для анкеты (интересы/цели/семейное положение/версии документов). */
  async catalogs(): Promise<{ interests: { code: string; nameRu: string }[]; goals: { code: string; nameRu: string }[]; maritalStatuses: string[]; documentVersions: Record<string, string> }> {
    const [interests, goals] = await Promise.all([
      this.prisma.interest.findMany({ where: { isActive: true }, orderBy: { code: 'asc' }, select: { code: true, nameRu: true } }),
      this.prisma.goal.findMany({ where: { isActive: true }, orderBy: { code: 'asc' }, select: { code: true, nameRu: true } }),
    ]);
    return {
      interests,
      goals,
      maritalStatuses: ['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED', 'COMPLICATED'],
      documentVersions: DOCUMENT_VERSIONS,
    };
  }

  /** Safety: нельзя открыть профиль пользователя, который ещё не опубликован (кроме своего). */
  assertVisible(profile: Pick<Profile, 'userId' | 'isPaused'>, requesterUserId: string): void {
    if (profile.userId !== requesterUserId && profile.isPaused) {
      throw notFound('Профиль');
    }
  }
}
