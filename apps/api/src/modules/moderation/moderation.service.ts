import { Injectable, Logger } from "@nestjs/common";
import {
  ModerationActionType,
  ReportCategory,
  ReportStatus,
  ReportTargetType,
} from "@prisma/client";
import { AuditService } from "../../common/audit/audit.service";
import {
  AppError,
  ErrorCodes,
  badRequest,
  forbidden,
  notFound,
} from "../../common/errors/app-error";
import { PrismaService } from "../../prisma/prisma.service";
import { RealtimeService } from "../../realtime/realtime.service";
import { NotificationsService } from "../notifications/notifications.service";

/**
 * Модерация (Этап 11).
 * - Пользователь подаёт жалобу (Report). Жалоба создаёт ModerationCase (очередь модерации).
 * - AI-триаж: адаптера нет (Q3) — риск не вычисляется автоматически; поле aiRiskScore остаётся null,
 *   приоритет ставится по категории (например, MINOR — максимальный). Никакой имитации AI-выводов.
 * - Действия сотрудника: предупреждение, временное ограничение, блокировка, удаление контента, без действий.
 *   Каждое действие — запись ModerationAction + AuditLog со staffUserId.
 * - Роли проверяются контроллером (RolesGuard): SUPPORT/ANALYST только чтение; MODERATOR — до ограничений;
 *   ADMIN — блок/удаление контента; SUPER_ADMIN — управление staff.
 * - Апелляции: пользователь подаёт, SUPER_ADMIN/ADMIN решает; одобрение снимает блокировку.
 */
@Injectable()
export class ModerationService {
  private readonly logger = new Logger(ModerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  private async myProfile(userId: string): Promise<string> {
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!profile) throw notFound("Профиль");
    return profile.id;
  }

  /** Приоритет очереди по категории. AI не имитируется (Q3) — только правила. */
  private priorityFor(category: ReportCategory): number {
    switch (category) {
      case "MINOR":
        return 100;
      case "HARASSMENT":
      case "INSULTS_THREATS":
        return 70;
      case "FRAUD":
      case "IMPERSONATION":
        return 60;
      case "INAPPROPRIATE_MEDIA":
        return 50;
      case "SPAM":
        return 20;
      default:
        return 10;
    }
  }

  async createReport(
    userId: string,
    dto: {
      targetType: ReportTargetType;
      targetId: string;
      category: ReportCategory;
      description?: string;
    },
  ) {
    const reporterProfileId = await this.myProfile(userId);

    // Проверяем существование цели и что это не сам себя.
    let targetProfileId: string | null = null;
    if (dto.targetType === "PROFILE") {
      const p = await this.prisma.profile.findUnique({
        where: { id: dto.targetId },
        select: { id: true },
      });
      if (!p) throw notFound("Профиль");
      targetProfileId = p.id;
      if (p.id === reporterProfileId)
        throw badRequest("Нельзя пожаловаться на себя", ErrorCodes.VALIDATION);
    } else if (dto.targetType === "MESSAGE") {
      const m = await this.prisma.message.findUnique({
        where: { id: dto.targetId },
        select: { id: true, chatId: true },
      });
      if (!m) throw notFound("Сообщение");
      await this.myProfile(userId); // жалобу на сообщение может подать любой участник — проверяем ниже
      const member = await this.prisma.chatMember.findUnique({
        where: {
          chatId_profileId: { chatId: m.chatId, profileId: reporterProfileId },
        },
      });
      if (!member) throw notFound("Сообщение");
      const other = await this.prisma.chatMember.findFirst({
        where: { chatId: m.chatId, profileId: { not: reporterProfileId } },
        select: { profileId: true },
      });
      targetProfileId = other?.profileId ?? null;
    } else if (dto.targetType === "PHOTO") {
      const media = await this.prisma.profilePhoto.findUnique({
        where: { id: dto.targetId },
        select: { profileId: true },
      });
      if (!media) throw notFound("Фото");
      targetProfileId = media.profileId;
      if (media.profileId === reporterProfileId)
        throw badRequest("Нельзя пожаловаться на себя", ErrorCodes.VALIDATION);
    } else if (dto.targetType === "VIDEO") {
      const media = await this.prisma.profileVideo.findUnique({
        where: { id: dto.targetId },
        select: { profileId: true },
      });
      if (!media) throw notFound("Видео");
      targetProfileId = media.profileId;
      if (media.profileId === reporterProfileId)
        throw badRequest("Нельзя пожаловаться на себя", ErrorCodes.VALIDATION);
    } else if (dto.targetType === "CHAT") {
      const member = await this.prisma.chatMember.findUnique({
        where: {
          chatId_profileId: {
            chatId: dto.targetId,
            profileId: reporterProfileId,
          },
        },
      });
      if (!member) throw notFound("Чат");
    }

    // Один пользователь — одна активная жалоба на одну цель (защита от спама жалобами).
    const existing = await this.prisma.report.findFirst({
      where: {
        reporterProfileId,
        targetType: dto.targetType,
        targetId: dto.targetId,
        status: { in: ["NEW", "AI_TRIAGED", "IN_REVIEW", "ESCALATED"] },
      },
    });
    if (existing) return { reportId: existing.id, duplicate: true };

    const report = await this.prisma.report.create({
      data: {
        reporterProfileId,
        reporterUserId: userId,
        targetType: dto.targetType,
        targetId: dto.targetId,
        targetProfileId,
        category: dto.category,
        description: dto.description ?? null,
        status: "AI_TRIAGED", // автоматического AI нет: статус выставляется правилом, aiRiskScore остаётся null
      },
    });
    const kase = await this.prisma.moderationCase.create({
      data: {
        reportId: report.id,
        targetType: report.targetType,
        targetId: report.targetId,
        priority: this.priorityFor(dto.category),
      },
    });
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: "report.created",
      targetType: "report",
      targetId: report.id,
      metadata: { category: dto.category },
    });
    return { reportId: report.id, caseId: kase.id, duplicate: false };
  }

  async myReports(userId: string) {
    const profileId = await this.myProfile(userId);
    const reports = await this.prisma.report.findMany({
      where: { reporterProfileId: profileId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return reports.map((r) => ({
      id: r.id,
      targetType: r.targetType,
      targetId: r.targetId,
      category: r.category,
      status: r.status,
      createdAt: r.createdAt,
      resolvedAt: r.resolvedAt,
    }));
  }

  // ---------- Очередь модерации ----------

  async queue(opts: { status?: string; limit?: number; cursor?: string }) {
    const limit = Math.min(opts.limit ?? 20, 50);
    const where: any = {};
    if (opts.status) where.status = opts.status;
    if (opts.cursor) {
      const d = new Date(opts.cursor);
      if (!Number.isNaN(d.getTime())) where.createdAt = { lt: d };
    }
    const cases = await this.prisma.moderationCase.findMany({
      where,
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
      take: limit + 1,
      include: {
        report: {
          select: {
            category: true,
            description: true,
            targetType: true,
            targetId: true,
            createdAt: true,
            status: true,
          },
        },
      },
    });
    const page = cases.slice(0, limit);
    return {
      items: page.map((c) => ({
        caseId: c.id,
        status: c.status,
        priority: c.priority,
        targetType: c.targetType,
        targetId: c.targetId,
        assigneeStaffId: c.assigneeStaffId,
        createdAt: c.createdAt,
        report: c.report
          ? {
              category: c.report.category,
              description: c.report.description,
              status: c.report.status,
            }
          : null,
      })),
      nextCursor:
        cases.length > limit
          ? page[page.length - 1].createdAt.toISOString()
          : null,
    };
  }

  async getCase(caseId: string) {
    const c = await this.prisma.moderationCase.findUnique({
      where: { id: caseId },
      include: {
        report: true,
        actions: { orderBy: { createdAt: "desc" } },
        appeals: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!c) throw notFound("Обращение");
    return c;
  }

  async assign(staffUserId: string, caseId: string) {
    await this.requireCase(caseId);
    const c = await this.prisma.moderationCase.update({
      where: { id: caseId },
      data: { assigneeStaffId: staffUserId, status: "IN_PROGRESS" },
    });
    await this.auditLogStaff(
      staffUserId,
      "moderation.case_assigned",
      "moderation_case",
      caseId,
    );
    return {
      caseId: c.id,
      status: c.status,
      assigneeStaffId: c.assigneeStaffId,
    };
  }

  private async requireCase(caseId: string) {
    const c = await this.prisma.moderationCase.findUnique({
      where: { id: caseId },
    });
    if (!c) throw notFound("Обращение");
    return c;
  }

  /**
   * Решение по обращению. role — роль сотрудника (проверена guard'ом),
   * политика прав дублируется здесь (defense in depth).
   */
  async decide(
    staffUserId: string,
    role: string,
    caseId: string,
    dto: {
      action: ModerationActionType;
      reason?: string;
      expiresAt?: string;
      restrictionDays?: number;
    },
  ) {
    const kase = await this.requireCase(caseId);

    // Права: SUPPORT/ANALYST не решают; MODERATOR — WARNING/NO_ACTION/TEMPORARY_RESTRICTION;
    // ADMIN/SUPER_ADMIN — всё, включая BLOCK и CONTENT_REMOVAL.
    if (role === "SUPPORT" || role === "ANALYST")
      throw forbidden(
        "Роль не позволяет принимать решения по обращениям",
        ErrorCodes.FORBIDDEN,
      );
    const wide = ["BLOCK", "CONTENT_REMOVAL"];
    if (role === "MODERATOR" && wide.includes(dto.action)) {
      throw forbidden("Действие требует роли ADMIN", ErrorCodes.FORBIDDEN);
    }

    let expiresAt: Date | null = null;
    if (dto.expiresAt) {
      const d = new Date(dto.expiresAt);
      if (Number.isNaN(d.getTime()))
        throw badRequest("Некорректная дата expiresAt", ErrorCodes.VALIDATION);
      expiresAt = d;
    } else if (dto.action === "TEMPORARY_RESTRICTION" && dto.restrictionDays) {
      expiresAt = new Date(Date.now() + dto.restrictionDays * 86400_000);
    }
    if (dto.action === "TEMPORARY_RESTRICTION" && !expiresAt)
      throw badRequest(
        "Для временного ограничения нужен expiresAt или restrictionDays",
        ErrorCodes.VALIDATION,
      );

    const result = await this.prisma.$transaction(async (tx) => {
      const action = await tx.moderationAction.create({
        data: {
          caseId,
          staffUserId,
          actionType: dto.action,
          reason: dto.reason ?? null,
          expiresAt,
        },
      });
      await tx.moderationCase.update({
        where: { id: caseId },
        data: { status: "RESOLVED", ...(kase.reportId ? {} : {}) },
      });
      if (kase.reportId) {
        await tx.report.update({
          where: { id: kase.reportId },
          data: {
            status:
              dto.action === "NO_ACTION"
                ? ReportStatus.DISMISSED
                : ReportStatus.ACTION_TAKEN,
            resolvedAt: new Date(),
          },
        });
      }
      return action;
    });

    // Применяем эффект действия.
    if (
      kase.targetType === "PROFILE" &&
      (dto.action === "BLOCK" || dto.action === "TEMPORARY_RESTRICTION")
    ) {
      const target = await this.prisma.profile.findUnique({
        where: { id: kase.targetId },
        select: { userId: true },
      });
      if (target) {
        if (dto.action === "BLOCK") {
          await this.prisma.user.update({
            where: { id: target.userId },
            data: { status: "BLOCKED" },
          });
          await this.revokeAllSessions(target.userId);
        } else if (expiresAt) {
          await this.prisma.profile.update({
            where: { id: kase.targetId },
            data: { isPaused: true },
          });
        }
        await this.notifications.notify({
          userId: target.userId,
          type: "REPORT_DECISION",
          payload: { caseId, action: dto.action },
          security: true, // решение модерации — юридически значимое, не глушится DND
        });
      }
    }
    if (kase.targetType === "PHOTO" && dto.action === "CONTENT_REMOVAL") {
      await this.prisma.profilePhoto
        .update({
          where: { id: kase.targetId },
          data: { moderationStatus: "REJECTED" },
        })
        .catch(() => undefined);
    }
    if (kase.targetType === "VIDEO" && dto.action === "CONTENT_REMOVAL") {
      await this.prisma.profileVideo
        .update({
          where: { id: kase.targetId },
          data: { moderationStatus: "REJECTED" },
        })
        .catch(() => undefined);
    }
    if (kase.targetType === "MESSAGE" && dto.action === "CONTENT_REMOVAL") {
      await this.prisma.message
        .update({
          where: { id: kase.targetId },
          data: { deletedForEveryoneAt: new Date(), textContent: null },
        })
        .catch(() => undefined);
    }

    await this.auditLogStaff(
      staffUserId,
      `moderation.${dto.action.toLowerCase()}`,
      "moderation_case",
      caseId,
      { actionId: result.id },
    );
    this.logger.log(
      `Case ${caseId} resolved with ${dto.action} by ${staffUserId}`,
    );
    return { caseId, actionId: result.id, action: dto.action, expiresAt };
  }

  /** Аудит действия сотрудника: и actorId, и staffUserId для трассировки RBAC. */
  private async auditLogStaff(
    staffUserId: string,
    action: string,
    targetType: string,
    targetId: string,
    metadata?: Record<string, string>,
  ) {
    await this.audit.log({
      actorType: "STAFF",
      actorId: staffUserId,
      action,
      targetType,
      targetId,
      metadata,
    });
    await this.prisma.auditLog
      .updateMany({
        where: { actorType: "STAFF", actorId: staffUserId, action, targetId },
        data: { staffUserId },
      })
      .catch(() => undefined);
  }

  private async revokeAllSessions(userId: string) {
    await this.prisma.userSession
      .updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      .catch(() => undefined);
  }

  // ---------- Апелляции ----------

  async createAppeal(userId: string, caseId: string, text: string) {
    const c = await this.requireCase(caseId);
    if (c.status === "OPEN")
      throw badRequest("По обращению ещё нет решения", ErrorCodes.VALIDATION);
    const action = await this.prisma.moderationAction.findFirst({
      where: { caseId },
      orderBy: { createdAt: "desc" },
    });
    const appeal = await this.prisma.appeal.create({
      data: {
        caseId,
        actionId: action?.id ?? null,
        appellantUserId: userId,
        text,
      },
    });
    return { appealId: appeal.id, status: appeal.status };
  }

  async appeals(status?: string) {
    const appeals = await this.prisma.appeal.findMany({
      where: status ? { status: status as any } : {},
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        case: {
          select: {
            id: true,
            targetType: true,
            targetId: true,
            report: { select: { category: true } },
          },
        },
      },
    });
    return appeals.map((a) => ({
      id: a.id,
      caseId: a.caseId,
      text: a.text,
      status: a.status,
      createdAt: a.createdAt,
      decidedAt: a.decidedAt,
      case: a.case,
    }));
  }

  async decideAppeal(
    staffUserId: string,
    role: string,
    appealId: string,
    approve: boolean,
  ) {
    if (role !== "ADMIN" && role !== "SUPER_ADMIN")
      throw forbidden(
        "Апелляции решают только ADMIN/SUPER_ADMIN",
        ErrorCodes.FORBIDDEN,
      );
    const appeal = await this.prisma.appeal.findUnique({
      where: { id: appealId },
      include: { case: true, action: true },
    });
    if (!appeal) throw notFound("Апелляция");
    if (appeal.status !== "PENDING")
      throw badRequest("Апелляция уже рассмотрена", ErrorCodes.VALIDATION);
    const updated = await this.prisma.appeal.update({
      where: { id: appealId },
      data: {
        status: approve ? "APPROVED" : "REJECTED",
        decidedByStaffId: staffUserId,
        decidedAt: new Date(),
      },
    });
    if (approve && appeal.case.targetType === "PROFILE") {
      const target = await this.prisma.profile.findUnique({
        where: { id: appeal.case.targetId },
        select: { userId: true },
      });
      if (target) {
        const user = await this.prisma.user.findUnique({
          where: { id: target.userId },
          select: { status: true },
        });
        if (user?.status === "BLOCKED") {
          await this.prisma.user.update({
            where: { id: target.userId },
            data: { status: "ACTIVE" },
          });
        }
        await this.prisma.profile
          .update({
            where: { id: appeal.case.targetId },
            data: { isPaused: false },
          })
          .catch(() => undefined);
      }
    }
    await this.auditLogStaff(
      staffUserId,
      approve ? "appeal.approved" : "appeal.rejected",
      "appeal",
      appealId,
    );
    return { appealId, status: updated.status };
  }

  // ---------- Статистика и аудит ----------

  async stats() {
    const [
      newReports,
      openCases,
      appealsPending,
      totalCases,
      blockedUsers,
      mediaPending,
    ] = await Promise.all([
      this.prisma.report.count({ where: { status: "NEW" } }),
      this.prisma.moderationCase.count({
        where: { status: { in: ["OPEN", "IN_PROGRESS", "ESCALATED"] } },
      }),
      this.prisma.appeal.count({ where: { status: "PENDING" } }),
      this.prisma.moderationCase.count(),
      this.prisma.user.count({ where: { status: "BLOCKED" } }),
      Promise.all([
        this.prisma.profilePhoto.count({
          where: { moderationStatus: "PENDING" },
        }),
        this.prisma.profileVideo.count({
          where: { moderationStatus: "PENDING" },
        }),
      ]).then(([a, b]) => a + b),
    ]);
    return {
      newReports,
      openCases,
      appealsPending,
      totalCases,
      blockedUsers,
      mediaPending,
    };
  }

  async auditLog(limit: number | undefined = 50, cursor?: string) {
    const take = Math.min(limit, 100);
    const where: any = {};
    if (cursor) {
      const d = new Date(cursor);
      if (!Number.isNaN(d.getTime())) where.createdAt = { lt: d };
    }
    const items = await this.prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: take + 1,
    });
    const page = items.slice(0, take);
    return {
      items: page.map((l) => ({
        id: l.id,
        createdAt: l.createdAt,
        actorType: l.actorType,
        actorId: l.actorId,
        action: l.action,
        targetType: l.targetType,
        targetId: l.targetId,
      })),
      nextCursor:
        items.length > take
          ? page[page.length - 1].createdAt.toISOString()
          : null,
    };
  }
}
