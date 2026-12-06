import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ErrorCodes, conflict, notFound } from '../../common/errors/app-error';

/** Срок, в течение которого пользователь может восстановить аккаунт (дней). */
export const DELETION_GRACE_DAYS = 30;

/**
 * Удаление аккаунта с окном восстановления.
 *
 * Немедленно: аккаунт в PENDING_DELETION, все сессии отозваны, профиль снят с публикации/скрыт —
 * доступ закрыт. Через DELETION_GRACE_DAYS задание очистки (внешний cron, Этап 15/16 запуска)
 * приводит к DELETED и обезличиванию.
 *
 * В этой среде фонового воркера нет: `purgeDue()` вызывается cron-ом. Честно: без запуска cron
 * автоматической очистки по расписанию не происходит; в отчёте это отмечено.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(private readonly prisma: PrismaService) {}

  async request(userId: string, reason?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profile: { select: { id: true } } },
    });
    if (!user) throw notFound('Пользователь');
    const active = await this.prisma.deletionRequest.findFirst({
      where: { userId, status: 'WAITING_RECOVERY' },
    });
    if (active) return this.present(active);

    const restoreDeadlineAt = new Date(Date.now() + DELETION_GRACE_DAYS * 24 * 3600 * 1000);
    const [request] = await this.prisma.$transaction([
      this.prisma.deletionRequest.create({
        data: { userId, status: 'WAITING_RECOVERY', restoreDeadlineAt, reason: reason?.trim() || null },
      }),
      this.prisma.user.update({ where: { id: userId }, data: { status: 'PENDING_DELETION' } }),
      // Все сессии отзываются немедленно; клиент после этого получит 401.
      this.prisma.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
      ...(user.profile?.id
        ? [this.prisma.profile.update({ where: { id: user.profile.id }, data: { isPaused: true } })]
        : []),
    ]);
    this.logger.log(`Deletion requested user=${userId} deadline=${restoreDeadlineAt.toISOString()}`);
    return this.present(request);
  }

  async cancel(userId: string) {
    const active = await this.prisma.deletionRequest.findFirst({
      where: { userId, status: 'WAITING_RECOVERY' },
    });
    if (!active) throw notFound('Активный запрос на удаление');
    if (active.restoreDeadlineAt.getTime() < Date.now()) {
      throw conflict('Срок восстановления истёк', ErrorCodes.DELETION_WINDOW_EXPIRED);
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { profile: { select: { id: true } } } });
    await this.prisma.$transaction([
      this.prisma.deletionRequest.update({ where: { id: active.id }, data: { status: 'RESTORED' } }),
      this.prisma.user.update({ where: { id: userId }, data: { status: 'ACTIVE' } }),
      ...(user?.profile?.id
        ? [this.prisma.profile.update({ where: { id: user.profile.id }, data: { isPaused: false } })]
        : []),
    ]);
    return { restored: true };
  }

  async status(userId: string) {
    const active = await this.prisma.deletionRequest.findFirst({
      where: { userId, status: { in: ['WAITING_RECOVERY', 'PURGING', 'PURGED'] } },
      orderBy: { requestedAt: 'desc' },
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
      where: { status: 'WAITING_RECOVERY', restoreDeadlineAt: { lt: new Date() } },
      take: limit,
      orderBy: { restoreDeadlineAt: 'asc' },
    });
    let purged = 0;
    for (const request of due) {
      await this.prisma.$transaction(async (tx) => {
        await tx.deletionRequest.update({ where: { id: request.id }, data: { status: 'PURGED', purgedAt: new Date() } });
        await tx.user.update({
          where: { id: request.userId },
          data: {
            status: 'DELETED',
            email: `deleted-${request.userId}@invalid.local`,
            phoneNormalized: null,
            phoneHash: null,
            deletedAt: new Date(),
          },
        });
        await tx.profile.updateMany({
          where: { userId: request.userId },
          data: { displayName: 'Удалённый профиль', bio: null, isPaused: true, completeness: 0 },
        });
        await tx.userSession.updateMany({ where: { userId: request.userId }, data: { revokedAt: new Date() } });
      });
      purged += 1;
    }
    if (purged) this.logger.log(`Purged ${purged} account(s) past restore window`);
    return { purged };
  }

  private present(r: { id: string; status: string; requestedAt: Date; restoreDeadlineAt: Date }) {
    return {
      requestId: r.id,
      status: r.status,
      requestedAt: r.requestedAt.toISOString(),
      restoreDeadlineAt: r.restoreDeadlineAt.toISOString(),
      graceDays: DELETION_GRACE_DAYS,
    };
  }
}
