import { Injectable, Logger } from "@nestjs/common";
import { Like, LikeStatus, Prisma } from "@prisma/client";
import { AuditService } from "../../common/audit/audit.service";
import {
  AppError,
  ErrorCodes,
  badRequest,
  notFound,
} from "../../common/errors/app-error";
import {
  ageFromBirthDate,
  roundDistance,
  distanceKm,
} from "../../common/utils/profile.util";
import { PrismaService } from "../../prisma/prisma.service";
import { RealtimeService } from "../../realtime/realtime.service";
import { NotificationsService } from "../notifications/notifications.service";

export interface LikeResult {
  likeId: string;
  status: LikeStatus;
  matched: boolean;
  matchId: string | null;
  chatId: string | null;
}

export interface IncomingLikeCard {
  likeId: string;
  profileId: string;
  displayName: string;
  age: number | null;
  cityName: string | null;
  distanceKm: number | null;
  mainPhotoId: string | null;
  isVerified: boolean;
  createdAt: Date;
  hasIntro: boolean;
  introStatus: string | null;
}

/**
 * Лайки и мэтчи.
 * Ключевые правила ТЗ:
 * - все лайки бесплатны, скрытых/платных списков нет;
 * - повторный лайк после отмены разрешён, но параллельные активные лайки запрещены
 *   (частичный уникальный индекс likes_active_unique из Этапа 2);
 * - мэтч создаётся в транзакции, канонический порядок A<B, идемпотентно (unique пара);
 * - мэтч даёт DIRECT-чат с directKey `a:b` (unique), чтобы чат не задвоился.
 */
@Injectable()
export class LikesService {
  private readonly logger = new Logger(LikesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
  ) {}

  private async myProfileId(userId: string): Promise<string> {
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { id: true, isPaused: true },
    });
    if (!profile)
      throw badRequest("Сначала заполните анкету", ErrorCodes.VALIDATION);
    return profile.id;
  }

  private async assertTargetProfile(
    targetProfileId: string,
    myProfileId: string,
  ): Promise<void> {
    if (targetProfileId === myProfileId)
      throw badRequest(
        "Нельзя лайкнуть собственную анкету",
        ErrorCodes.VALIDATION,
      );
    const target = await this.prisma.profile.findUnique({
      where: { id: targetProfileId },
      include: { user: { select: { status: true } } },
    });
    if (!target || target.user.status !== "ACTIVE") throw notFound("Анкета");
    const blocked = await this.prisma.block.findFirst({
      where: {
        OR: [
          { blockerProfileId: myProfileId, blockedProfileId: targetProfileId },
          { blockerProfileId: targetProfileId, blockedProfileId: myProfileId },
        ],
      },
    });
    if (blocked) throw notFound("Анкета");
  }

  /** Поставить лайк. Идемпотентно: повторный активный лайк возвращает существующий. */
  async like(userId: string, targetProfileId: string): Promise<LikeResult> {
    const fromProfileId = await this.myProfileId(userId);
    await this.assertTargetProfile(targetProfileId, fromProfileId);

    // Идемпотентность при гонках: частичный индекс ловит дубль, мы его перехватываем.
    let like: Like | null = await this.prisma.like.findFirst({
      where: { fromProfileId, toProfileId: targetProfileId, status: "ACTIVE" },
    });
    let created = false;
    if (!like) {
      try {
        like = await this.prisma.like.create({
          data: {
            fromProfileId,
            toProfileId: targetProfileId,
            status: "ACTIVE",
          },
        });
        created = true;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          // Параллельный запрос уже создал активный лайк — это не ошибка для клиента.
          like = await this.prisma.like.findFirstOrThrow({
            where: {
              fromProfileId,
              toProfileId: targetProfileId,
              status: "ACTIVE",
            },
          });
        } else {
          throw error;
        }
      }
    }
    if (created) {
      await this.audit.log({
        actorType: "USER",
        actorId: userId,
        action: "like.created",
        targetType: "profile",
        targetId: targetProfileId,
      });
      this.realtime.emitToUser(targetProfileId, "like.created", {
        likeId: like.id,
        fromProfileId,
        createdAt: new Date().toISOString(),
      });
      const targetUser = await this.prisma.profile.findUnique({
        where: { id: targetProfileId },
        select: { userId: true },
      });
      if (targetUser) {
        // Группировка: один пакет «новые лайки» на получателя за сутки.
        await this.notifications.notify({
          userId: targetUser.userId,
          type: "NEW_LIKE",
          payload: { likeId: like.id, fromProfileId },
          dedupeKey: `like:${targetProfileId}`,
        });
      }
    }

    // Взаимный лайк → мэтч + чат в одной транзакции.
    const reciprocal = await this.prisma.like.findFirst({
      where: {
        fromProfileId: targetProfileId,
        toProfileId: fromProfileId,
        status: "ACTIVE",
      },
    });
    if (!reciprocal) {
      return {
        likeId: like.id,
        status: like.status,
        matched: false,
        matchId: null,
        chatId: null,
      };
    }

    const [a, b] = [fromProfileId, targetProfileId].sort();
    const match = await this.prisma.$transaction(async (tx) => {
      const likeA = a === fromProfileId ? like : reciprocal;
      const likeB = a === fromProfileId ? reciprocal : like;
      const existing = await tx.match.findUnique({
        where: { profileAId_profileBId: { profileAId: a, profileBId: b } },
      });
      const m =
        existing ??
        (await tx.match.create({
          data: {
            profileAId: a,
            profileBId: b,
            likeAId: likeA.id,
            likeBId: likeB.id,
            status: "ACTIVE",
          },
        }));
      // Чат для мэтча: directKey уникален, гонка закрыта upsert'ом.
      const directKey = `${a}:${b}`;
      const chat = await tx.chat.upsert({
        where: { directKey },
        create: {
          kind: "DIRECT",
          directKey,
          members: { create: [{ profileId: a }, { profileId: b }] },
        },
        update: {},
      });
      return { match: m, chatId: chat.id };
    });

    await this.audit.log({
      actorType: "SYSTEM",
      action: "match.created",
      targetType: "match",
      targetId: match.match.id,
      metadata: { chat: match.chatId },
    });
    const matchUsers = await this.prisma.profile.findMany({
      where: { id: { in: [fromProfileId, targetProfileId] } },
      select: { userId: true },
    });
    for (const mu of matchUsers) {
      await this.notifications.notify({
        userId: mu.userId,
        type: "MATCH",
        payload: { matchId: match.match.id, chatId: match.chatId },
      });
    }
    this.realtime.emitToProfiles(
      [fromProfileId, targetProfileId],
      "match.created",
      {
        matchId: match.match.id,
        chatId: match.chatId,
        profileAId: a,
        profileBId: b,
      },
    );
    return {
      likeId: like.id,
      status: like.status,
      matched: true,
      matchId: match.match.id,
      chatId: match.chatId,
    };
  }

  /**
   * Отменить свой лайк. Мэтч становится INACTIVE (чат остаётся, история не удаляется),
   * повторный лайк создаёт новый активный лайк (частичный индекс позволяет).
   * Вступительное сообщение НЕ удаляется — обойти «одно вступление на пару» отменой нельзя.
   */
  async cancel(
    userId: string,
    targetProfileId: string,
  ): Promise<{ cancelled: boolean; matchDeactivated: boolean }> {
    const fromProfileId = await this.myProfileId(userId);
    const like = await this.prisma.like.findFirst({
      where: { fromProfileId, toProfileId: targetProfileId, status: "ACTIVE" },
    });
    if (!like) throw notFound("Активный лайк");
    const [a, b] = [fromProfileId, targetProfileId].sort();
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.like.update({
        where: { id: like.id },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });
      const match = await tx.match.findUnique({
        where: { profileAId_profileBId: { profileAId: a, profileBId: b } },
      });
      if (match && match.status === "ACTIVE") {
        await tx.match.update({
          where: { id: match.id },
          data: { status: "INACTIVE" },
        });
        return true;
      }
      return false;
    });
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: "like.cancelled",
      targetType: "profile",
      targetId: targetProfileId,
    });
    return { cancelled: true, matchDeactivated: result };
  }

  /** Отклонить входящий лайк (дизлайк): статус DECLINED, мэтч не создаётся. */
  async decline(
    userId: string,
    likeId: string,
  ): Promise<{ declined: boolean }> {
    const myProfileId = await this.myProfileId(userId);
    const like = await this.prisma.like.findFirst({
      where: { id: likeId, toProfileId: myProfileId, status: "ACTIVE" },
    });
    if (!like) throw notFound("Входящий лайк");
    await this.prisma.like.update({
      where: { id: like.id },
      data: { status: "DECLINED" },
    });
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: "like.declined",
      targetType: "profile",
      targetId: like.fromProfileId,
    });
    return { declined: true };
  }

  /**
   * Вкладки «Входящие / Исходящие / Взаимные». Всё бесплатно, без скрытых списков.
   * Входящие не раскрывают ничего, кроме карточки; никаких ограничений на просмотр.
   */
  async incoming(
    userId: string,
    cursor?: string,
    limit = 20,
  ): Promise<{ items: IncomingLikeCard[]; nextCursor: string | null }> {
    const myProfileId = await this.myProfileId(userId);
    const me = await this.prisma.profile.findUniqueOrThrow({
      where: { id: myProfileId },
      include: { location: true },
    });
    const rows = await this.prisma.like.findMany({
      where: { toProfileId: myProfileId, status: "ACTIVE" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      take: limit + 1,
      include: {
        from: {
          include: {
            user: { select: { birthDate: true, status: true } },
            location: true,
          },
        },
      },
    });
    const myLat = me.location ? Number(me.location.latitude) : null;
    const myLng = me.location ? Number(me.location.longitude) : null;
    const page = rows.slice(0, limit);
    const intros = await this.prisma.introMessage.findMany({
      where: {
        fromProfileId: { in: page.map((r) => r.fromProfileId) },
        toProfileId: myProfileId,
      },
      select: { fromProfileId: true, status: true },
    });
    const introByFrom = new Map(intros.map((i) => [i.fromProfileId, i.status]));
    const profileIds = page.map((r) => r.fromProfileId);
    const mainPhotos = await this.prisma.profile.findMany({
      where: { id: { in: profileIds } },
      select: { id: true, mainPhotoId: true },
    });
    const mainPhotoByProfile = new Map(
      mainPhotos.map((p) => [p.id, p.mainPhotoId]),
    );
    const items: IncomingLikeCard[] = page.map((r) => {
      const lat = r.from.location ? Number(r.from.location.latitude) : null;
      const lng = r.from.location ? Number(r.from.location.longitude) : null;
      return {
        likeId: r.id,
        profileId: r.fromProfileId,
        displayName: r.from.displayName,
        age: ageFromBirthDate(r.from.user.birthDate),
        cityName: r.from.cityName,
        distanceKm:
          myLat != null && myLng != null && lat != null && lng != null
            ? roundDistance(distanceKm(myLat, myLng, lat, lng))
            : null,
        mainPhotoId: mainPhotoByProfile.get(r.fromProfileId) ?? null,
        isVerified: r.from.isVerified,
        createdAt: r.createdAt,
        hasIntro: introByFrom.has(r.fromProfileId),
        introStatus: introByFrom.get(r.fromProfileId) ?? null,
      };
    });
    return {
      items,
      nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
    };
  }

  async outgoing(
    userId: string,
    cursor?: string,
    limit = 20,
  ): Promise<{ items: IncomingLikeCard[]; nextCursor: string | null }> {
    const myProfileId = await this.myProfileId(userId);
    const me = await this.prisma.profile.findUniqueOrThrow({
      where: { id: myProfileId },
      include: { location: true },
    });
    const rows = await this.prisma.like.findMany({
      where: { fromProfileId: myProfileId, status: "ACTIVE" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      take: limit + 1,
      include: {
        to: {
          include: { user: { select: { birthDate: true } }, location: true },
        },
      },
    });
    const myLat = me.location ? Number(me.location.latitude) : null;
    const myLng = me.location ? Number(me.location.longitude) : null;
    const page = rows.slice(0, limit);
    const items: IncomingLikeCard[] = page.map((r) => {
      const lat = r.to.location ? Number(r.to.location.latitude) : null;
      const lng = r.to.location ? Number(r.to.location.longitude) : null;
      return {
        likeId: r.id,
        profileId: r.toProfileId,
        displayName: r.to.displayName,
        age: ageFromBirthDate(r.to.user.birthDate),
        cityName: r.to.cityName,
        distanceKm:
          myLat != null && myLng != null && lat != null && lng != null
            ? roundDistance(distanceKm(myLat, myLng, lat, lng))
            : null,
        mainPhotoId: r.to.mainPhotoId,
        isVerified: r.to.isVerified,
        createdAt: r.createdAt,
        hasIntro: false,
        introStatus: null,
      };
    });
    return {
      items,
      nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
    };
  }

  /** Взаимные — активные мэтчи. */
  async mutual(userId: string, cursor?: string, limit = 20) {
    const myProfileId = await this.myProfileId(userId);
    const rows = await this.prisma.match.findMany({
      where: {
        status: "ACTIVE",
        OR: [{ profileAId: myProfileId }, { profileBId: myProfileId }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      take: limit + 1,
      include: {
        profileA: { include: { user: { select: { birthDate: true } } } },
        profileB: { include: { user: { select: { birthDate: true } } } },
      },
    });
    const page = rows.slice(0, limit);
    const items = page.map((m) => {
      const other = m.profileAId === myProfileId ? m.profileB : m.profileA;
      const directKey = [m.profileAId, m.profileBId].sort().join(":");
      return {
        matchId: m.id,
        profileId: other.id,
        displayName: other.displayName,
        age: ageFromBirthDate(other.user.birthDate),
        cityName: other.cityName,
        mainPhotoId: other.mainPhotoId,
        isVerified: other.isVerified,
        createdAt: m.createdAt,
        directKey,
      };
    });
    return {
      items,
      nextCursor: rows.length > limit ? page[page.length - 1]!.id : null,
    };
  }

  /** Кто лайкнул меня и кого лайкнул я — для вкладок счётчиков. */
  async counters(
    userId: string,
  ): Promise<{ incoming: number; outgoing: number; mutual: number }> {
    const myProfileId = await this.myProfileId(userId);
    const [incoming, outgoing, mutual] = await Promise.all([
      this.prisma.like.count({
        where: { toProfileId: myProfileId, status: "ACTIVE" },
      }),
      this.prisma.like.count({
        where: { fromProfileId: myProfileId, status: "ACTIVE" },
      }),
      this.prisma.match.count({
        where: {
          status: "ACTIVE",
          OR: [{ profileAId: myProfileId }, { profileBId: myProfileId }],
        },
      }),
    ]);
    return { incoming, outgoing, mutual };
  }
}
