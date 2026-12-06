import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { notFound } from "../../common/errors/app-error";

export interface UpdatePrivacyInput {
  showOnline?: boolean;
  showDistance?: boolean;
  acceptIntroMessages?: boolean;
  introFromVerifiedOnly?: boolean;
  visibility?: "PUBLIC" | "HIDDEN";
}

/**
 * Приватность: настройки и экспорт данных.
 *
 * Экспорт — право субъекта ПДн (152-ФЗ, ст. 14/20; GDPR-аналог data portability).
 * В экспорт НЕ попадают: пароль/хэши, токены, чужие персональные данные (имена собеседников
 * заменены на идентификаторы профиля), внутренние поля модерации по третьим лицам.
 */
@Injectable()
export class PrivacyService {
  private readonly logger = new Logger(PrivacyService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getSettings(userId: string) {
    const settings = await this.prisma.userPrivacySettings.upsert({
      where: { userId },
      create: { userId },
      update: {},
    });
    return {
      showOnline: settings.showOnline,
      showDistance: settings.showDistance,
      acceptIntroMessages: settings.acceptIntroMessages,
      introFromVerifiedOnly: settings.introFromVerifiedOnly,
      visibility: settings.visibility,
    };
  }

  async updateSettings(userId: string, input: UpdatePrivacyInput) {
    const data = {
      ...(input.showOnline !== undefined
        ? { showOnline: input.showOnline }
        : {}),
      ...(input.showDistance !== undefined
        ? { showDistance: input.showDistance }
        : {}),
      ...(input.acceptIntroMessages !== undefined
        ? { acceptIntroMessages: input.acceptIntroMessages }
        : {}),
      ...(input.introFromVerifiedOnly !== undefined
        ? { introFromVerifiedOnly: input.introFromVerifiedOnly }
        : {}),
      ...(input.visibility ? { visibility: input.visibility } : {}),
    };
    const settings = await this.prisma.userPrivacySettings.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return {
      showOnline: settings.showOnline,
      showDistance: settings.showDistance,
      acceptIntroMessages: settings.acceptIntroMessages,
      introFromVerifiedOnly: settings.introFromVerifiedOnly,
      visibility: settings.visibility,
    };
  }

  /**
   * Экспорт данных пользователя. Ограничен по объёму: сообщения — последние 5 000,
   * история просмотров — последние 1 000; это документируется в ответе (truncated).
   */
  async exportData(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: {
          include: {
            photos: true,
            videos: true,
            interests: { include: { interest: { select: { code: true } } } },
            goals: { include: { goal: { select: { code: true } } } },
          },
        },
        settings: true,
        privacySettings: true,
        notificationPrefs: true,
      },
    });
    if (!user) throw notFound("Пользователь");
    const profile = user.profile;

    const [messages, likesOut, likesIn, favorites, views, reports, deletions] =
      await Promise.all([
        profile
          ? this.prisma.message.findMany({
              where: { senderProfileId: profile.id },
              orderBy: { createdAt: "desc" },
              take: 5000,
              select: {
                id: true,
                chatId: true,
                type: true,
                textContent: true,
                createdAt: true,
                deletedForEveryoneAt: true,
              },
            })
          : [],
        profile
          ? this.prisma.like.findMany({
              where: { fromProfileId: profile.id },
              select: { toProfileId: true, status: true, createdAt: true },
            })
          : [],
        profile
          ? this.prisma.like.findMany({
              where: { toProfileId: profile.id },
              select: { fromProfileId: true, status: true, createdAt: true },
            })
          : [],
        profile
          ? this.prisma.favorite.findMany({
              where: { profileId: profile.id },
              select: { favoriteProfileId: true, createdAt: true },
            })
          : [],
        profile
          ? this.prisma.profileView.findMany({
              where: { viewerProfileId: profile.id },
              orderBy: { createdAt: "desc" },
              take: 1000,
              select: { viewedProfileId: true, createdAt: true },
            })
          : [],
        profile
          ? this.prisma.report.findMany({
              where: { reporterProfileId: profile.id },
              select: {
                id: true,
                category: true,
                status: true,
                createdAt: true,
                resolvedAt: true,
              },
            })
          : [],
        this.prisma.deletionRequest.findMany({
          where: { userId },
          select: {
            id: true,
            status: true,
            requestedAt: true,
            restoreDeadlineAt: true,
            purgedAt: true,
          },
        }),
      ]);

    this.logger.log(`Data export user=${userId} messages=${messages.length}`);
    return {
      exportedAt: new Date().toISOString(),
      format: "loveface-export/1",
      truncated: {
        messages: messages.length === 5000,
        views: views.length === 1000,
      },
      account: {
        id: user.id,
        status: user.status,
        // Телефон/почта маскируются частично: файл может быть переслан, полный контакт не нужен.
        email: maskEmail(user.email),
        phone: user.phoneNormalized ? maskPhone(user.phoneNormalized) : null,
        birthDate: user.birthDate?.toISOString().slice(0, 10) ?? null,
        createdAt: user.createdAt.toISOString(),
        consentDocumentVersions: process.env.DOCUMENT_VERSIONS ?? null,
      },
      profile: profile
        ? {
            id: profile.id,
            displayName: profile.displayName,
            bio: profile.bio,
            cityName: profile.cityName,
            gender: profile.gender,
            isPaused: profile.isPaused,
            completeness: profile.completeness,
            interests: profile.interests.map((i) => i.interest.code),
            goals: profile.goals.map((g) => g.goal.code),
            photos: profile.photos.map((p) => ({
              id: p.id,
              sortOrder: p.sortOrder,
              createdAt: p.createdAt.toISOString(),
            })),
            videos: profile.videos.map((v) => ({
              id: v.id,
              durationSec: v.durationSec,
              createdAt: v.createdAt.toISOString(),
            })),
          }
        : null,
      settings: {
        privacy: user.privacySettings
          ? {
              showOnline: user.privacySettings.showOnline,
              showDistance: user.privacySettings.showDistance,
              acceptIntroMessages: user.privacySettings.acceptIntroMessages,
              introFromVerifiedOnly: user.privacySettings.introFromVerifiedOnly,
              visibility: user.privacySettings.visibility,
            }
          : null,
        notifications: user.notificationPrefs ?? null,
      },
      // Сообщения содержат только собственные тексты и id чата; имена собеседников намеренно не выгружаются.
      messages,
      likes: {
        outgoing: likesOut,
        incoming: likesIn,
        incomingCount: likesIn.length,
      },
      favorites,
      views,
      reports: reports.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        resolvedAt: r.resolvedAt?.toISOString() ?? null,
      })),
      deletionRequests: deletions.map((d) => ({
        ...d,
        requestedAt: d.requestedAt.toISOString(),
        restoreDeadlineAt: d.restoreDeadlineAt.toISOString(),
        purgedAt: d.purgedAt?.toISOString() ?? null,
      })),
    };
  }
}

function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${local.slice(0, 2)}***@${domain}`;
}

function maskPhone(phone: string): string {
  return `***${phone.slice(-4)}`;
}
