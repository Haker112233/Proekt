import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AppError, ErrorCodes, notFound } from "../../common/errors/app-error";
import { PrismaService } from "../../prisma/prisma.service";

/**
 * Админ-сервис (Этап 11): поиск пользователей по безопасным полям, сводная статистика,
 * remote config с версионированием и записью автора изменения.
 * ПДн: e-mail и телефон в списках маскируются, полные значения доступны только отдельным
 * аудируемым действием (не реализовано — см. ограничения).
 */
@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService) {}

  private maskEmail(email: string): string {
    const [user, domain] = email.split("@");
    return `${user.slice(0, 2)}***@${domain ?? ""}`;
  }

  async searchUsers(q: string, limit = 20) {
    const take = Math.min(limit, 50);
    const where: Prisma.UserWhereInput = q
      ? {
          OR: [
            { email: { contains: q, mode: "insensitive" } },
            { phoneNormalized: { contains: q.replace(/\D/g, "") } },
            { profile: { displayName: { contains: q, mode: "insensitive" } } },
          ],
        }
      : {};
    const users = await this.prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        email: true,
        phoneNormalized: true,
        status: true,
        createdAt: true,
        lastActiveAt: true,
        profile: {
          select: {
            id: true,
            displayName: true,
            cityName: true,
            isPaused: true,
            completeness: true,
          },
        },
      },
    });
    return users.map((u) => ({
      userId: u.id,
      email: u.email ? this.maskEmail(u.email) : null,
      phone: u.phoneNormalized ? `***${u.phoneNormalized.slice(-4)}` : null,
      status: u.status,
      createdAt: u.createdAt,
      lastActiveAt: u.lastActiveAt,
      profile: u.profile,
    }));
  }

  async overview() {
    const now = Date.now();
    const day = new Date(now - 86400_000);
    const week = new Date(now - 7 * 86400_000);
    const [
      users,
      active,
      published,
      newDay,
      newWeek,
      messages,
      matches,
      likes,
      reportsNew,
      pendingPhotos,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { lastActiveAt: { gte: week } } }),
      this.prisma.profile.count({ where: { completeness: { gte: 100 } } }),
      this.prisma.user.count({ where: { createdAt: { gte: day } } }),
      this.prisma.user.count({ where: { createdAt: { gte: week } } }),
      this.prisma.message.count({ where: { createdAt: { gte: day } } }),
      this.prisma.match.count({ where: { createdAt: { gte: day } } }),
      this.prisma.like.count({ where: { createdAt: { gte: day } } }),
      this.prisma.report.count({
        where: { status: { in: ["NEW", "AI_TRIAGED", "IN_REVIEW"] } },
      }),
      this.prisma.profilePhoto.count({
        where: { moderationStatus: "PENDING" },
      }),
    ]);
    return {
      users: { total: users, active7d: active, completeProfiles: published },
      growth: { newLastDay: newDay, newLastWeek: newWeek },
      activity24h: { messages, matches, likes },
      moderation: { openReports: reportsNew, pendingPhotos },
    };
  }

  // -------- Remote config --------

  async listConfig() {
    return this.prisma.remoteConfig.findMany({ orderBy: { key: "asc" } });
  }

  async setConfig(
    staffId: string,
    key: string,
    value: Prisma.InputJsonValue,
    description?: string,
  ) {
    const existing = await this.prisma.remoteConfig.findUnique({
      where: { key },
    });
    const saved = await this.prisma.remoteConfig.upsert({
      where: { key },
      create: {
        key,
        value,
        description,
        version: 1,
        updatedByStaffId: staffId,
      },
      update: {
        value,
        description,
        version: { increment: 1 },
        updatedByStaffId: staffId,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        actorType: "STAFF",
        actorId: staffId,
        staffUserId: staffId,
        action: existing ? "remote_config.updated" : "remote_config.created",
        targetType: "remote_config",
        targetId: saved.id,
        metadata: { key, version: saved.version },
      },
    });
    return saved;
  }

  async deleteConfig(staffId: string, key: string) {
    const existing = await this.prisma.remoteConfig.findUnique({
      where: { key },
    });
    if (!existing)
      throw new AppError(ErrorCodes.NOT_FOUND, "Параметр не найден", 404);
    await this.prisma.remoteConfig.delete({ where: { key } });
    await this.prisma.auditLog.create({
      data: {
        actorType: "STAFF",
        actorId: staffId,
        staffUserId: staffId,
        action: "remote_config.deleted",
        targetType: "remote_config",
        targetId: existing.id,
        metadata: { key },
      },
    });
    return { deleted: true };
  }

  /** Публичный список параметров для клиентов (только безопасные ключи). */
  async publicConfig() {
    const rows = await this.prisma.remoteConfig.findMany({
      where: { key: { not: { startsWith: "internal." } } },
    });
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  /** Мониторинг: базовое здоровье сервиса без внешних систем. */
  async monitoring() {
    const started = Date.now();
    await this.prisma.$queryRaw`SELECT 1`;
    const dbLatencyMs = Date.now() - started;
    const [sessions, activeSessions, failedAudits] = await Promise.all([
      this.prisma.userSession.count({
        where: { revokedAt: null, expiresAt: { gt: new Date() } },
      }),
      this.prisma.user.count({
        where: { lastActiveAt: { gte: new Date(Date.now() - 15 * 60_000) } },
      }),
      this.prisma.auditLog.count({
        where: {
          action: { contains: "failed" },
          createdAt: { gte: new Date(Date.now() - 86400_000) },
        },
      }),
    ]);
    return {
      status: "ok",
      dbLatencyMs,
      uptimeSec: Math.floor(process.uptime()),
      memory: { rssMb: Math.round(process.memoryUsage().rss / 1048576) },
      sessions: { active: sessions, usersOnline15m: activeSessions },
      alerts24h: { failedEvents: failedAudits },
    };
  }
}
