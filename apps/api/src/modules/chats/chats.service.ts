import { Injectable, Logger } from '@nestjs/common';
import { ErrorCodes, forbidden, notFound } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';

export interface ChatListItem {
  chatId: string;
  kind: 'DIRECT';
  peer: {
    profileId: string;
    displayName: string;
    mainPhotoId: string | null;
    isVerified: boolean;
    isOnline: boolean;
    lastActiveAt: Date;
  };
  lastMessage: {
    id: string;
    senderProfileId: string;
    type: string;
    preview: string;
    createdAt: Date;
    deleted: boolean;
  } | null;
  unreadCount: number;
  isPinned: boolean;
  isMuted: boolean;
  lastMessageAt: Date | null;
}

@Injectable()
export class ChatsService {
  private readonly logger = new Logger(ChatsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async myProfileId(userId: string): Promise<string> {
    const profile = await this.prisma.profile.findUnique({ where: { userId }, select: { id: true } });
    if (!profile) throw notFound('Профиль');
    return profile.id;
  }

  /** Доступ к чату: только участник, членство не удалено, собеседник не заблокирован. */
  async assertMember(chatId: string, profileId: string): Promise<{ chatId: string; memberId: string; peerProfileId: string }> {
    const member = await this.prisma.chatMember.findUnique({
      where: { chatId_profileId: { chatId, profileId } },
      include: { chat: { include: { members: true } } },
    });
    if (!member || member.deletedAt) throw notFound('Чат');
    const other = member.chat.members.find((m) => m.profileId !== profileId);
    if (!other) throw notFound('Чат');
    const blocked = await this.prisma.block.findFirst({
      where: {
        OR: [
          { blockerProfileId: profileId, blockedProfileId: other.profileId },
          { blockerProfileId: other.profileId, blockedProfileId: profileId },
        ],
      },
    });
    if (blocked) throw forbidden('Общение с этим пользователем недоступно', ErrorCodes.FORBIDDEN);
    return { chatId, memberId: member.id, peerProfileId: other.profileId };
  }

  /**
   * Список чатов: закреплённые сверху, затем по времени последнего сообщения.
   * Поиск по имени собеседника и тексту последнего сообщения.
   */
  async list(userId: string, options: { query?: string; pinnedOnly?: boolean }): Promise<ChatListItem[]> {
    const profileId = await this.myProfileId(userId);
    const q = options.query?.trim();
    const chats = await this.prisma.chat.findMany({
      where: {
        members: { some: { profileId, deletedAt: null, ...(options.pinnedOnly ? { isPinned: true } : {}) } },
      },
      orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 100,
      include: {
        members: {
          where: { profileId: { not: profileId } },
          include: {
            profile: {
              include: {
                user: { select: { status: true } },
              },
            },
          },
        },
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, senderProfileId: true, type: true, textContent: true, createdAt: true, deletedForEveryoneAt: true } },
      },
    });
    const myMemberships = await this.prisma.chatMember.findMany({
      where: { profileId, chatId: { in: chats.map((c) => c.id) } },
      select: { chatId: true, isPinned: true, notificationsMuted: true, lastReadAt: true },
    });
    const memberByChat = new Map(myMemberships.map((m) => [m.chatId, m]));

    const items: ChatListItem[] = [];
    for (const chat of chats) {
      const peer = chat.members[0]?.profile;
      if (!peer) continue;
      // Приватность: удалённый/заблокированный/скрытый собеседник — чат не показываем в списке.
      if (peer.isPaused || peer.user.status !== 'ACTIVE') continue;
      const last = chat.messages[0] ?? null;
      const membership = memberByChat.get(chat.id)!;
      const preview = last ? this.previewOf(last.type, last.textContent, Boolean(last.deletedForEveryoneAt)) : '';
      if (q) {
        const haystack = `${peer.displayName} ${preview}`.toLowerCase();
        if (!haystack.includes(q.toLowerCase())) continue;
      }
      const unreadCount = await this.prisma.message.count({
        where: {
          chatId: chat.id,
          senderProfileId: { not: profileId },
          deletedForEveryoneAt: null,
          ...(membership.lastReadAt ? { createdAt: { gt: membership.lastReadAt } } : {}),
        },
      });
      items.push({
        chatId: chat.id,
        kind: 'DIRECT',
        peer: {
          profileId: peer.id,
          displayName: peer.displayName,
          mainPhotoId: peer.mainPhotoId,
          isVerified: peer.isVerified,
          isOnline: peer.lastActiveAt.getTime() >= Date.now() - 10 * 60_000,
          lastActiveAt: peer.lastActiveAt,
        },
        lastMessage: last
          ? {
              id: last.id,
              senderProfileId: last.senderProfileId,
              type: last.type,
              preview,
              createdAt: last.createdAt,
              deleted: Boolean(last.deletedForEveryoneAt),
            }
          : null,
        unreadCount,
        isPinned: membership.isPinned,
        isMuted: membership.notificationsMuted,
        lastMessageAt: chat.lastMessageAt,
      });
    }
    // Закреплённые сверху (стабильная сортировка внутри групп).
    items.sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0));
    return items;
  }

  private previewOf(type: string, text: string | null, deleted: boolean): string {
    if (deleted) return 'Сообщение удалено';
    switch (type) {
      case 'TEXT':
        return (text ?? '').slice(0, 120);
      case 'VOICE':
        return 'Голосовое сообщение';
      case 'VIDEO_CIRCLE':
        return 'Видео-кружок';
      case 'PHOTO':
        return 'Фото';
      case 'VIDEO':
        return 'Видео';
      case 'SYSTEM':
        return (text ?? '').slice(0, 120);
      default:
        return (text ?? '').slice(0, 120);
    }
  }

  async pin(userId: string, chatId: string, pinned: boolean): Promise<{ isPinned: boolean }> {
    const profileId = await this.myProfileId(userId);
    await this.assertMember(chatId, profileId);
    await this.prisma.chatMember.update({
      where: { chatId_profileId: { chatId, profileId } },
      data: { isPinned: pinned },
    });
    return { isPinned: pinned };
  }

  /** «Удалить чат у себя»: членство помечается deletedAt; собеседник ничего не теряет. */
  async removeForMe(userId: string, chatId: string): Promise<void> {
    const profileId = await this.myProfileId(userId);
    await this.assertMember(chatId, profileId);
    await this.prisma.chatMember.update({
      where: { chatId_profileId: { chatId, profileId } },
      data: { deletedAt: new Date() },
    });
  }

  /** Полная очистка истории у себя: clearedAt + скрытие всех сообщений через MessageVisibility. */
  async clearHistory(userId: string, chatId: string): Promise<{ hidden: number }> {
    const profileId = await this.myProfileId(userId);
    const { memberId } = await this.assertMember(chatId, profileId);
    const messages = await this.prisma.message.findMany({ where: { chatId }, select: { id: true } });
    await this.prisma.$transaction([
      this.prisma.chatMember.update({ where: { chatId_profileId: { chatId, profileId } }, data: { clearedAt: new Date(), lastReadAt: new Date() } }),
      ...messages.map((m) =>
        this.prisma.messageVisibility.upsert({
          where: { messageId_profileId: { messageId: m.id, profileId } },
          create: { messageId: m.id, profileId, chatMemberId: memberId, isVisible: false, hiddenAt: new Date() },
          update: { isVisible: false, hiddenAt: new Date() },
        }),
      ),
    ]);
    return { hidden: messages.length };
  }

  /** Отметить чат прочитанным (lastReadAt/lastReadMessageId). */
  async markRead(userId: string, chatId: string, messageId?: string): Promise<{ readAt: Date }> {
    const profileId = await this.myProfileId(userId);
    await this.assertMember(chatId, profileId);
    let lastId = messageId;
    if (!lastId) {
      const last = await this.prisma.message.findFirst({
        where: { chatId, deletedForEveryoneAt: null },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      lastId = last?.id;
    }
    const now = new Date();
    await this.prisma.chatMember.update({
      where: { chatId_profileId: { chatId, profileId } },
      data: { lastReadAt: now, ...(lastId ? { lastReadMessageId: lastId } : {}) },
    });
    const peer = await this.prisma.chatMember.findFirst({
      where: { chatId, profileId: { not: profileId } },
      select: { profileId: true },
    });
    if (peer) {
      this.realtime.emitToUser(peer.profileId, 'message.read', {
        chatId,
        byProfileId: profileId,
        messageId: lastId ?? null,
        readAt: now.toISOString(),
      });
    }
    return { readAt: now };
  }

  async mute(userId: string, chatId: string, muted: boolean): Promise<{ isMuted: boolean }> {
    const profileId = await this.myProfileId(userId);
    await this.assertMember(chatId, profileId);
    await this.prisma.chatMember.update({
      where: { chatId_profileId: { chatId, profileId } },
      data: { notificationsMuted: muted },
    });
    return { isMuted: muted };
  }
}
