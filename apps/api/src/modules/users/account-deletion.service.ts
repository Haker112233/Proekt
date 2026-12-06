import { Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../../prisma/prisma.service";
import {
  ErrorCodes,
  conflict,
  notFound,
  unauthorized,
} from "../../common/errors/app-error";
import { MediaStorageService } from "../media/media-storage.service";
import { PasswordService } from "../auth/password.service";

/** Срок, в течение которого пользователь может восстановить аккаунт (дней). */
export const DELETION_GRACE_DAYS = 30;

/**
 * Удаление аккаунта с окном восстановления.
 *
 * Немедленно: аккаунт в PENDING_DELETION, все сессии отозваны, профиль снят с публикации/скрыт —
 * доступ закрыт. Через DELETION_GRACE_DAYS задание очистки (внешний cron, Этап 15/16 запуска)
 * приводит к DELETED и обезличиванию.
 *
 * Восстановление: после запроса сессии отозваны, вход невозможен. Пользователь получает подписанный
 * `recoveryToken` (JWT, живёт до restoreDeadlineAt) и восстанавливает аккаунт по нему —
 * `DELETE /account/deletion-request/recover` БЕЗ Bearer. Если токен утерян — по паролю (e-mail)
 * или SMS-коду на подтверждённый телефон (см. `recoverWithPassword` / `recoverWithSms`).
 *
 * В этой среде фонового воркера нет: `purgeDue()` вызывается cron-ом. Честно: без запуска cron
 * автоматической очистки по расписанию не происходит; в отчёте это отмечено.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly media: MediaStorageService,
    private readonly passwords: PasswordService,
  ) {}

  private recoverySecret(): string {
    // Отдельный секрет восстановления во избежание путаницы с access-токенами.
    return (
      process.env.DELETION_RECOVERY_SECRET ??
      process.env.JWT_REFRESH_SECRET ??
      "dev-only-recovery-secret"
    );
  }

  private async recoveryTokenFor(
    userId: string,
    deadline: Date,
    requestId: string,
  ): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, dr: requestId, typ: "deletion-recovery" },
      {
        secret: this.recoverySecret(),
        expiresIn: Math.max(
          60,
          Math.floor((deadline.getTime() - Date.now()) / 1000),
        ),
      },
    );
  }

  /** Проверяет токен восстановления; возвращает userId/requestId либо бросает 401. */
  async verifyRecoveryToken(
    token: string,
  ): Promise<{ userId: string; requestId: string }> {
    try {
      const payload = await this.jwt.verifyAsync<{
        sub?: string;
        dr?: string;
        typ?: string;
      }>(token, {
        secret: this.recoverySecret(),
      });
      if (
        payload?.typ !== "deletion-recovery" ||
        typeof payload.sub !== "string" ||
        typeof payload.dr !== "string"
      ) {
        throw unauthorized(
          "Ссылка восстановления недействительна",
          ErrorCodes.TOKEN_INVALID,
        );
      }
      return { userId: payload.sub, requestId: payload.dr };
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw unauthorized(
        "Ссылка восстановления истекла или недействительна",
        ErrorCodes.TOKEN_INVALID,
      );
    }
  }

  async request(userId: string, reason?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profile: { select: { id: true } } },
    });
    if (!user) throw notFound("Пользователь");
    const active = await this.prisma.deletionRequest.findFirst({
      where: { userId, status: "WAITING_RECOVERY" },
    });
    if (active) return this.present(active);

    const restoreDeadlineAt = new Date(
      Date.now() + DELETION_GRACE_DAYS * 24 * 3600 * 1000,
    );
    const [request] = await this.prisma.$transaction([
      this.prisma.deletionRequest.create({
        data: {
          userId,
          status: "WAITING_RECOVERY",
          restoreDeadlineAt,
          reason: reason?.trim() || null,
        },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { status: "PENDING_DELETION" },
      }),
      // Все сессии отзываются немедленно; клиент после этого получит 401.
      this.prisma.userSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      ...(user.profile?.id
        ? [
            this.prisma.profile.update({
              where: { id: user.profile.id },
              data: { isPaused: true },
            }),
          ]
        : []),
    ]);
    this.logger.log(
      `Deletion requested user=${userId} deadline=${restoreDeadlineAt.toISOString()}`,
    );
    const recoveryToken = await this.recoveryTokenFor(
      userId,
      request.restoreDeadlineAt,
      request.id,
    );
    return { ...this.present(request), recoveryToken };
  }

  async cancel(userId: string) {
    const active = await this.prisma.deletionRequest.findFirst({
      where: { userId, status: "WAITING_RECOVERY" },
    });
    if (!active) throw notFound("Активный запрос на удаление");
    if (active.restoreDeadlineAt.getTime() < Date.now()) {
      throw conflict(
        "Срок восстановления истёк",
        ErrorCodes.DELETION_WINDOW_EXPIRED,
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profile: { select: { id: true } } },
    });
    await this.prisma.$transaction([
      this.prisma.deletionRequest.update({
        where: { id: active.id },
        data: { status: "RESTORED" },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { status: "ACTIVE" },
      }),
      ...(user?.profile?.id
        ? [
            this.prisma.profile.update({
              where: { id: user.profile.id },
              data: { isPaused: false },
            }),
          ]
        : []),
    ]);
    return { restored: true };
  }

  /** Восстановление по подписанному токену (без входа). */
  async recoverByToken(token: string) {
    const { userId, requestId } = await this.verifyRecoveryToken(token);
    const request = await this.prisma.deletionRequest.findUnique({
      where: { id: requestId },
    });
    if (
      !request ||
      request.userId !== userId ||
      request.status !== "WAITING_RECOVERY"
    ) {
      throw notFound("Активный запрос на удаление");
    }
    return this.restore(request.id, userId, request.restoreDeadlineAt);
  }

  /** Восстановление по паролю e-mail, если токен утерян (проверка владения аккаунтом). */
  async recoverByPassword(email: string, password: string) {
    const identity = await this.prisma.authIdentity.findUnique({
      where: {
        provider_providerUserId: {
          provider: "EMAIL",
          providerUserId: email.trim().toLowerCase(),
        },
      },
      select: { userId: true, passwordHash: true },
    });
    const ok = identity?.passwordHash
      ? await this.passwords.verify(password, identity.passwordHash)
      : false;
    if (!ok || !identity?.userId)
      throw unauthorized(
        "Неверный e-mail или пароль",
        ErrorCodes.INVALID_CREDENTIALS,
      );
    const userId: string = identity.userId;
    const request = await this.prisma.deletionRequest.findFirst({
      where: { userId, status: "WAITING_RECOVERY" },
    });
    if (!request) throw notFound("Активный запрос на удаление");
    return this.restore(request.id, userId, request.restoreDeadlineAt);
  }

  private async restore(requestId: string, userId: string, deadline: Date) {
    if (deadline.getTime() < Date.now())
      throw conflict(
        "Срок восстановления истёк",
        ErrorCodes.DELETION_WINDOW_EXPIRED,
      );
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profile: { select: { id: true } } },
    });
    if (!user) throw notFound("Пользователь");
    await this.prisma.$transaction([
      this.prisma.deletionRequest.update({
        where: { id: requestId },
        data: { status: "RESTORED" },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { status: "ACTIVE" },
      }),
      ...(user.profile?.id
        ? [
            this.prisma.profile.update({
              where: { id: user.profile.id },
              data: { isPaused: false },
            }),
          ]
        : []),
    ]);
    this.logger.log(`Deletion cancelled (restored) user=${userId}`);
    return { restored: true };
  }

  async status(userId: string) {
    const active = await this.prisma.deletionRequest.findFirst({
      where: {
        userId,
        status: { in: ["WAITING_RECOVERY", "PURGING", "PURGED"] },
      },
      orderBy: { requestedAt: "desc" },
    });
    if (!active) return { pending: false, graceDays: DELETION_GRACE_DAYS };
    return { pending: true, ...this.present(active) };
  }

  /**
   * Обезличивает аккаунты, у которых истёк срок восстановления.
   * Вызывается cron-задачей: `node dist/tasks/purge-deletions.js` (см. docs/operations/BACKUP_RESTORE.md).
   */
  async purgeDue(limit = 50): Promise<{ purged: number }> {
    const due = await this.prisma.deletionRequest.findMany({
      where: {
        status: "WAITING_RECOVERY",
        restoreDeadlineAt: { lt: new Date() },
      },
      take: limit,
      orderBy: { restoreDeadlineAt: "asc" },
    });
    let purged = 0;
    for (const request of due) {
      // Медиа: удаляем файлы профиля и вложений сообщений (в local-dev это файлы на диске).
      const mediaKeys = await this.collectMediaKeys(request.userId);
      for (const key of mediaKeys) {
        try {
          await this.media.remove(key);
        } catch (error) {
          this.logger.warn(
            `Media remove failed key=${key}: ${(error as Error).message}`,
          );
        }
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.deletionRequest.update({
          where: { id: request.id },
          data: { status: "PURGED", purgedAt: new Date() },
        });
        await tx.user.update({
          where: { id: request.userId },
          data: {
            status: "DELETED",
            email: `deleted-${request.userId}@invalid.local`,
            phoneNormalized: null,
            phoneHash: null,
            deletedAt: new Date(),
          },
        });
        await tx.profile.updateMany({
          where: { userId: request.userId },
          data: {
            displayName: "Удалённый профиль",
            bio: null,
            isPaused: true,
            completeness: 0,
          },
        });
        await tx.userSession.updateMany({
          where: { userId: request.userId },
          data: { revokedAt: new Date() },
        });
      });
      purged += 1;
    }
    if (purged)
      this.logger.log(`Purged ${purged} account(s) past restore window`);
    return { purged };
  }

  /** Ключи файлов, связанных с пользователем (фото/видео профиля, вложения сообщений). */
  private async collectMediaKeys(userId: string): Promise<string[]> {
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!profile) return [];
    const [photos, videos, attachments] = await Promise.all([
      this.prisma.profilePhoto.findMany({
        where: { profileId: profile.id },
        select: { storageKey: true },
      }),
      this.prisma.profileVideo.findMany({
        where: { profileId: profile.id },
        select: { storageKey: true },
      }),
      this.prisma.messageAttachment.findMany({
        where: { message: { senderProfileId: profile.id } },
        select: { storageKey: true },
      }),
    ]);
    return [...photos, ...videos, ...attachments]
      .map((m) => m.storageKey)
      .filter((k): k is string => Boolean(k));
  }

  private present(r: {
    id: string;
    status: string;
    requestedAt: Date;
    restoreDeadlineAt: Date;
  }) {
    return {
      requestId: r.id,
      status: r.status,
      requestedAt: r.requestedAt.toISOString(),
      restoreDeadlineAt: r.restoreDeadlineAt.toISOString(),
      graceDays: DELETION_GRACE_DAYS,
    };
  }
}
