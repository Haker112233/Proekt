import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import {
  ErrorCodes,
  badRequest,
  conflict,
  notFound,
} from "../../common/errors/app-error";

/**
 * Блокировки.
 *
 * Блокировка — состояние профиля (Block), а не «удаление» данных. Следствия:
 * - оба профиля исчезают из лент/лайков/избранного/истории друг друга (фильтры уже в модулях);
 * - переписка становится недоступна обеим сторонам (`ChatsService.assertMember` → 403);
 * - при блокировке активный мэтч/чат не удаляются, чтобы снятие блока не создавало дублей;
 *   общение остаётся закрытым до явного «разблокировать» и нового шага к общению.
 */
@Injectable()
export class BlocksService {
  private readonly logger = new Logger(BlocksService.name);

  constructor(private readonly prisma: PrismaService) {}

  private async myProfileId(userId: string): Promise<string> {
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!profile) throw notFound("Профиль");
    return profile.id;
  }

  async list(userId: string) {
    const profileId = await this.myProfileId(userId);
    const rows = await this.prisma.block.findMany({
      where: { blockerProfileId: profileId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        reason: true,
        blocked: { select: { id: true, displayName: true, mainPhotoId: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      reason: row.reason,
      profileId: row.blocked.id,
      displayName: row.blocked.displayName,
      photoUrl: row.blocked.mainPhotoId
        ? `/api/v1/media/photo/${row.blocked.mainPhotoId}`
        : null,
    }));
  }

  async block(userId: string, targetProfileId: string, reason?: string) {
    const profileId = await this.myProfileId(userId);
    if (profileId === targetProfileId)
      throw badRequest("Нельзя заблокировать себя", ErrorCodes.VALIDATION);
    const target = await this.prisma.profile.findUnique({
      where: { id: targetProfileId },
      select: { id: true },
    });
    if (!target) throw notFound("Профиль");

    const existing = await this.prisma.block.findUnique({
      where: {
        blockerProfileId_blockedProfileId: {
          blockerProfileId: profileId,
          blockedProfileId: targetProfileId,
        },
      },
    });
    if (existing)
      throw conflict("Пользователь уже заблокирован", ErrorCodes.CONFLICT);

    const created = await this.prisma.block.create({
      data: {
        blockerProfileId: profileId,
        blockedProfileId: targetProfileId,
        reason: reason?.trim() || null,
      },
    });
    this.logger.log(
      `Block created blocker=${profileId} blocked=${targetProfileId}`,
    );
    return { blocked: true, blockId: created.id };
  }

  async unblock(userId: string, targetProfileId: string) {
    const profileId = await this.myProfileId(userId);
    const existing = await this.prisma.block.findUnique({
      where: {
        blockerProfileId_blockedProfileId: {
          blockerProfileId: profileId,
          blockedProfileId: targetProfileId,
        },
      },
    });
    if (!existing) throw notFound("Блокировка");
    await this.prisma.block.delete({ where: { id: existing.id } });
    this.logger.log(
      `Block removed blocker=${profileId} blocked=${targetProfileId}`,
    );
    return { blocked: false };
  }

  /** Используется чатами для быстрой проверки (уже есть в assertMember, оставлено как утилита). */
  async isBlockedEitherWay(
    profileA: string,
    profileB: string,
  ): Promise<boolean> {
    const found = await this.prisma.block.findFirst({
      where: {
        OR: [
          { blockerProfileId: profileA, blockedProfileId: profileB },
          { blockerProfileId: profileB, blockedProfileId: profileA },
        ],
      },
      select: { id: true },
    });
    return Boolean(found);
  }
}
