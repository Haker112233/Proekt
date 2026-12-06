import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface AuditEntry {
  actorType: 'USER' | 'STAFF' | 'SYSTEM';
  actorId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  /** Только неперсональные метаданные: без телефонов, e-mail, координат и текстов сообщений. */
  metadata?: Prisma.InputJsonValue;
}

/**
 * Аудит значимых действий (вход, ротация сессий, блокировка, модерация).
 * Запись не должна ронять основной сценарий: ошибки логируются без ПДн.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorType: entry.actorType,
          actorId: entry.actorId ?? null,
          action: entry.action,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId ?? null,
          metadata: entry.metadata ?? {},
        },
      });
    } catch (error) {
      this.logger.error(`Audit write failed for ${entry.action}: ${(error as Error).message}`);
    }
  }
}
