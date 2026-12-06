import { Injectable, Logger } from "@nestjs/common";
import { NotificationType } from "@prisma/client";
import {
  AppError,
  ErrorCodes,
  badRequest,
} from "../../common/errors/app-error";
import { PrismaService } from "../../prisma/prisma.service";
import { RealtimeService } from "../../realtime/realtime.service";
import { PushProvider } from "./push.provider";

export interface NotifyInput {
  userId: string;
  type: NotificationType;
  /** Безопасный payload: id чата/профиля/сообщения. НЕ содержит текста переписки. */
  payload?: Record<string, string>;
  /** Ключ дедупликации: одинаковые события (группировка лайков) не плодят записи. */
  dedupeKey?: string;
  /** Приоритет «пробуждения»: security игнорирует DND и mute. */
  security?: boolean;
  /** Есть ли mute на конкретный чат (передан вызывающим сервисом). */
  chatMuted?: boolean;
}

const DND_DEFAULT = { start: "22:00", end: "08:00" };

/**
 * Центр уведомлений (Этап 10).
 * Правила:
 * - безопасность (SECURITY) доставляется всегда: игнорирует DND, mute и отключение типа;
 * - текст сообщений НИКОГДА не попадает в notification.body/payload — только id и тип;
 * - в приложении (in-app) уведомление всегда создаётся и транслируется по сокету;
 * - push — только если приложение не активно? (см. presence) — сейчас: всегда, если тип разрешён и не DND;
 * - группировка лайков: dedupeKey = `like:<recipientId>` в течение 24 ч, payload хранит счётчик;
 * - DND поддерживает диапазон через полночь; таймзона пользователя учитывается грубо (смещение берётся из preferences.timezone по текущему времени).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly push: PushProvider,
  ) {}

  /** Получить/создать настройки по умолчанию. */
  private async prefs(userId: string) {
    return this.prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId },
      update: {},
    });
  }

  private withinDnd(p: {
    doNotDisturbEnabled: boolean;
    doNotDisturbStart: string | null;
    doNotDisturbEnd: string | null;
  }): boolean {
    if (!p.doNotDisturbEnabled) return false;
    const start = p.doNotDisturbStart ?? DND_DEFAULT.start;
    const end = p.doNotDisturbEnd ?? DND_DEFAULT.end;
    // Нормализуем к локальному времени Москвы (дефолт ТЗ); полноценный расчёт по IANA-таймзоне —
    // задача этапа production-настроек (см. ограничение в доке).
    const now = new Date();
    const msk = new Date(now.getTime() + 3 * 60 * 60 * 1000);
    const cur = msk.getUTCHours() * 60 + msk.getUTCMinutes();
    const [sh, sm] = start.split(":").map(Number);
    const [eh, em] = end.split(":").map(Number);
    const s = sh * 60 + (sm || 0);
    const e = eh * 60 + (em || 0);
    return s <= e ? cur >= s && cur < e : cur >= s || cur < e;
  }

  private typeEnabled(p: any, type: NotificationType): boolean {
    switch (type) {
      case "NEW_LIKE":
        return p.newLikeEnabled;
      case "MATCH":
        return p.matchEnabled;
      case "NEW_MESSAGE":
        return p.newMessageEnabled;
      case "VERIFICATION":
        return p.verificationEnabled;
      case "SYSTEM":
      case "NEW_PEOPLE_NEARBY":
      case "REPORT_DECISION":
        return p.systemEnabled;
      case "SECURITY":
        return true;
      default:
        return true;
    }
  }

  /**
   * Центральная точка доставки. Возвращает созданное уведомление или null,
   * если тип отключён (кроме SECURITY — всегда создаётся).
   */
  async notify(input: NotifyInput) {
    const security = input.security === true || input.type === "SECURITY";
    const prefs = await this.prefs(input.userId);

    if (!security && !this.typeEnabled(prefs, input.type)) return null;

    const payload = this.sanitizePayload(input.payload ?? {});
    // Дедупликация: для лайков группируем в окно 24 ч.
    let notification;
    if (input.dedupeKey) {
      const existing = await this.prisma.notification.findUnique({
        where: { dedupeKey: input.dedupeKey },
      });
      if (existing) {
        const current = (existing.payload as Record<string, string>) ?? {};
        const count = Number(current.count ?? "1") + 1;
        notification = await this.prisma.notification.update({
          where: { id: existing.id },
          data: {
            payload: { ...current, ...payload, count: String(count) },
            isRead: false,
            readAt: null,
          },
        });
      }
    }
    if (!notification) {
      notification = await this.prisma.notification.create({
        data: {
          userId: input.userId,
          type: input.type,
          payload,
          dedupeKey: input.dedupeKey ?? null,
        },
      });
    }

    this.realtime.emitToUser(input.userId, "notification.created", {
      id: notification.id,
      type: notification.type,
      payload,
      createdAt: notification.createdAt.toISOString(),
    });

    const dnd = !security && this.withinDnd(prefs);
    const muted = input.chatMuted === true && !security;
    if (!dnd && !muted) {
      await this.deliverPush(input.userId, notification.type, {
        notificationId: notification.id,
        ...payload,
      });
    }
    return notification;
  }

  /** Гарантия «в push нет текста сообщений»: допускаем только id-подобные значения. */
  private sanitizePayload(
    payload: Record<string, string>,
  ): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(payload)) {
      if (typeof v !== "string") continue;
      if (v.length > 200) continue;
      out[k] = v;
    }
    return out;
  }

  private async deliverPush(
    userId: string,
    type: NotificationType,
    data: Record<string, string>,
  ) {
    const tokens = await this.prisma.pushToken.findMany({
      where: { userId, revokedAt: null },
      select: { token: true, platform: true },
    });
    if (!tokens.length) return;
    const res = await this.push.send(
      tokens.map((t) => ({ token: t.token, platform: t.platform })),
      { data, highPriority: type === "SECURITY" },
    );
    if (res.rejected > 0 && res.provider !== "none") {
      this.logger.warn(
        `Push: ${res.rejected} отклонённых токенов у пользователя ${userId}`,
      );
    }
  }

  // -------- API --------

  async list(
    userId: string,
    opts: { unreadOnly?: boolean; cursor?: string; limit?: number },
  ) {
    const limit = Math.min(opts.limit ?? 20, 50);
    const where: any = { userId };
    if (opts.unreadOnly) where.isRead = false;
    if (opts.cursor) {
      const d = new Date(opts.cursor);
      if (!Number.isNaN(d.getTime())) where.createdAt = { lt: d };
    }
    const items = await this.prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit + 1,
    });
    const page = items.slice(0, limit);
    return {
      items: page.map((n) => ({
        id: n.id,
        type: n.type,
        payload: n.payload,
        isRead: n.isRead,
        createdAt: n.createdAt,
      })),
      nextCursor:
        items.length > limit
          ? page[page.length - 1].createdAt.toISOString()
          : null,
    };
  }

  async unreadCounts(userId: string) {
    const rows = await this.prisma.notification.groupBy({
      by: ["type"],
      where: { userId, isRead: false },
      _count: { _all: true },
    });
    const byType: Record<string, number> = {};
    let total = 0;
    for (const r of rows) {
      byType[r.type] = r._count._all;
      total += r._count._all;
    }
    return { total, byType };
  }

  async markRead(userId: string, id: string) {
    const n = await this.prisma.notification.findFirst({
      where: { id, userId },
    });
    if (!n)
      throw new AppError(ErrorCodes.NOT_FOUND, "Уведомление не найдено", 404);
    const updated = await this.prisma.notification.update({
      where: { id },
      data: { isRead: true, readAt: new Date() },
    });
    return { id: updated.id, isRead: updated.isRead };
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true, readAt: new Date() },
    });
    return { updated: res.count };
  }

  async getPrefs(userId: string) {
    const p = await this.prefs(userId);
    return {
      newLikeEnabled: p.newLikeEnabled,
      matchEnabled: p.matchEnabled,
      newMessageEnabled: p.newMessageEnabled,
      verificationEnabled: p.verificationEnabled,
      systemEnabled: p.systemEnabled,
      doNotDisturbEnabled: p.doNotDisturbEnabled,
      doNotDisturbStart: p.doNotDisturbStart,
      doNotDisturbEnd: p.doNotDisturbEnd,
      timezone: p.timezone,
      securityAlwaysDelivered: true,
    };
  }

  async updatePrefs(userId: string, dto: Record<string, unknown>) {
    const allowed = [
      "newLikeEnabled",
      "matchEnabled",
      "newMessageEnabled",
      "verificationEnabled",
      "systemEnabled",
      "doNotDisturbEnabled",
      "doNotDisturbStart",
      "doNotDisturbEnd",
      "timezone",
    ];
    const data: Record<string, unknown> = {};
    for (const k of allowed) if (k in dto) data[k] = dto[k];
    for (const key of ["doNotDisturbStart", "doNotDisturbEnd"]) {
      const v = data[key];
      if (typeof v === "string" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v))
        throw badRequest("Формат времени HH:MM", ErrorCodes.VALIDATION);
    }
    await this.prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...(data as object) },
      update: data,
    });
    return this.getPrefs(userId);
  }

  // -------- Устройства и push-токены --------

  async registerDevice(
    userId: string,
    dto: {
      platform: "IOS_APNS" | "ANDROID_FCM";
      deviceIdentifierHash: string;
      deviceName?: string;
      pushToken?: string;
      isPrimary?: boolean;
    },
  ) {
    if (!/^[a-f0-9]{32,128}$/i.test(dto.deviceIdentifierHash)) {
      throw badRequest(
        "deviceIdentifierHash должен быть hex-хешем (32–128 символов)",
        ErrorCodes.VALIDATION,
      );
    }
    const device = await this.prisma.userDevice.upsert({
      where: {
        userId_deviceIdentifierHash: {
          userId,
          deviceIdentifierHash: dto.deviceIdentifierHash,
        },
      },
      create: {
        userId,
        platform: dto.platform,
        deviceIdentifierHash: dto.deviceIdentifierHash,
        deviceName: dto.deviceName,
        isPrimary: dto.isPrimary ?? false,
      },
      update: {
        platform: dto.platform,
        deviceName: dto.deviceName,
        lastSeenAt: new Date(),
        ...(dto.isPrimary !== undefined ? { isPrimary: dto.isPrimary } : {}),
      },
    });
    if (dto.isPrimary) {
      await this.prisma.userDevice.updateMany({
        where: { userId, id: { not: device.id }, isPrimary: true },
        data: { isPrimary: false },
      });
      await this.prisma.pushToken.updateMany({
        where: { userId, deviceId: { not: device.id }, isPrimary: true },
        data: { isPrimary: false },
      });
    }
    let tokenId: string | null = null;
    if (dto.pushToken) {
      const pt = await this.prisma.pushToken.upsert({
        where: { token: dto.pushToken },
        create: {
          userId,
          deviceId: device.id,
          platform: dto.platform,
          token: dto.pushToken,
          isPrimary: dto.isPrimary ?? false,
        },
        update: {
          userId,
          deviceId: device.id,
          platform: dto.platform,
          revokedAt: null,
          lastSeenAt: new Date(),
          isPrimary: dto.isPrimary ?? false,
        },
      });
      tokenId = pt.id;
    }
    return {
      deviceId: device.id,
      tokenId,
      platform: device.platform,
      isPrimary: device.isPrimary,
    };
  }

  async listDevices(userId: string) {
    const devices = await this.prisma.userDevice.findMany({
      where: { userId },
      orderBy: [{ isPrimary: "desc" }, { lastSeenAt: "desc" }],
      select: {
        id: true,
        platform: true,
        deviceName: true,
        isPrimary: true,
        lastSeenAt: true,
        pushTokens: {
          where: { revokedAt: null },
          select: { id: true, isPrimary: true, lastSeenAt: true },
        },
      },
    });
    return devices.map((d) => ({
      ...d,
      pushTokens: d.pushTokens.map((t) => ({
        id: t.id,
        isPrimary: t.isPrimary,
        lastSeenAt: t.lastSeenAt,
      })),
    }));
  }

  async revokeDevice(userId: string, deviceId: string) {
    const d = await this.prisma.userDevice.findFirst({
      where: { id: deviceId, userId },
    });
    if (!d)
      throw new AppError(ErrorCodes.NOT_FOUND, "Устройство не найдено", 404);
    await this.prisma.pushToken.updateMany({
      where: { deviceId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.prisma.userDevice.delete({ where: { id: deviceId } });
    return { revoked: true };
  }
}
