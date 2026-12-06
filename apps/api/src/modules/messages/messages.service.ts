import { Injectable, Logger } from '@nestjs/common';
import { AttachmentKind, MediaModerationStatus, MessageType, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { AppError, ErrorCodes, badRequest, forbidden, notFound } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { extForMime, MediaStorageService } from '../media/media-storage.service';
import { ChatsService } from '../chats/chats.service';
import { RealtimeService } from '../../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';

export const MAX_MESSAGE_SECONDS = 300;
export const VIEW_ONCE_TTL_MIN = 24 * 60;

export interface MessageView {
  id: string;
  chatId: string;
  senderProfileId: string;
  type: MessageType;
  text: string | null;
  durationSec: number | null;
  createdAt: Date;
  editedAt: Date | null;
  deleted: boolean;
  replyToId: string | null;
  attachments: Array<{
    id: string;
    kind: AttachmentKind;
    url: string;
    mimeType: string;
    durationSec: number | null;
    viewOnce: boolean;
    opened: boolean;
  }>;
}

export interface SendMessageInput {
  chatId: string;
  clientMessageId: string;
  type: 'TEXT' | 'VOICE' | 'VIDEO_CIRCLE' | 'PHOTO' | 'VIDEO';
  text?: string;
  replyToId?: string;
  durationSec?: number;
  viewOnce?: boolean;
  file?: { buffer: Buffer; declaredMime: string };
}

/**
 * Сообщения в чате.
 * Ключевые правила:
 * - идемпотентность offline queue: @@unique([chatId, clientMessageId]) — повтор не создаёт дубль;
 * - права: только участник чата, собеседник не заблокирован;
 * - редактирование/удаление — только автор; удаление «для всех» клеит deletedForEveryoneAt;
 * - одноразовые медиа: после просмотра получателем доступ аннулируется на сервере (viewOnceOpenedAt);
 * - видимость сообщений — отдельная модель MessageVisibility (удаление у себя/очистка истории);
 * - медиа ≤300 c, типы проверяются по сигнатуре файла.
 */
@Injectable()
export class MessagesService {
  private readonly logger = new Logger(MessagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: MediaStorageService,
    private readonly chats: ChatsService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Идемпотентная отправка сообщения. */
  async send(userId: string, input: SendMessageInput): Promise<{ message: MessageView; duplicate: boolean }> {
    const profileId = await this.chats.myProfileId(userId);
    await this.chats.assertMember(input.chatId, profileId);

    const existing = await this.prisma.message.findUnique({
      where: { chatId_clientMessageId: { chatId: input.chatId, clientMessageId: input.clientMessageId } },
      include: { attachments: true },
    });
    if (existing) {
      return { message: this.toView(existing, existing.attachments, profileId), duplicate: true };
    }

    // Валидация контента.
    let text: string | null = null;
    if (input.type === 'TEXT') {
      text = input.text?.trim() ?? '';
      if (!text) throw badRequest('Пустое сообщение', ErrorCodes.VALIDATION);
      if (text.length > 4000) throw badRequest('Текст длиннее 4000 символов', ErrorCodes.VALIDATION);
    }
    const needsFile = input.type !== 'TEXT';
    if (needsFile && !input.file) throw badRequest('Для этого типа нужен файл', ErrorCodes.VALIDATION);
    if (input.durationSec != null && input.durationSec > MAX_MESSAGE_SECONDS) {
      throw badRequest(`Голосовые/видео не длиннее ${MAX_MESSAGE_SECONDS} секунд`, ErrorCodes.VALIDATION);
    }
    if (input.replyToId) {
      const reply = await this.prisma.message.findFirst({ where: { id: input.replyToId, chatId: input.chatId } });
      if (!reply) throw badRequest('Сообщение для ответа не найдено в этом чате', ErrorCodes.VALIDATION);
    }

    let attachmentData: Prisma.MessageAttachmentCreateWithoutMessageInput | null = null;
    if (input.file) {
      const mime =
        input.type === 'PHOTO'
          ? this.storage.detectImageMime(input.file.buffer)
          : input.type === 'VOICE'
            ? this.detectAudio(input.file.buffer)
            : this.storage.detectVideoMime(input.file.buffer);
      if (!mime) throw badRequest('Содержимое файла не соответствует заявленному типу', ErrorCodes.VALIDATION);
      const stored = await this.storage.save(input.file.buffer, mime, extForMime(mime));
      attachmentData = {
        kind:
          input.type === 'PHOTO' ? AttachmentKind.PHOTO : input.type === 'VOICE' ? AttachmentKind.VOICE : input.type === 'VIDEO_CIRCLE' ? AttachmentKind.VIDEO_CIRCLE : AttachmentKind.VIDEO,
        storageKey: stored.key,
        mimeType: mime,
        sizeBytes: BigInt(stored.sizeBytes),
        durationSec: input.durationSec ?? null,
        moderationStatus: MediaModerationStatus.APPROVED,
        viewOnce: Boolean(input.viewOnce),
        ...(input.viewOnce ? { viewOnceExpiresAt: new Date(Date.now() + VIEW_ONCE_TTL_MIN * 60_000) } : {}),
      };
    }

    const typeMap: Record<SendMessageInput['type'], MessageType> = {
      TEXT: MessageType.TEXT,
      VOICE: MessageType.VOICE,
      VIDEO_CIRCLE: MessageType.VIDEO_CIRCLE,
      PHOTO: MessageType.PHOTO,
      VIDEO: MessageType.VIDEO,
    };

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const message = await tx.message.create({
          data: {
            chatId: input.chatId,
            senderProfileId: profileId,
            clientMessageId: input.clientMessageId,
            type: typeMap[input.type],
            textContent: text,
            durationSec: input.durationSec ?? null,
            replyToId: input.replyToId ?? null,
            ...(attachmentData ? { attachments: { create: attachmentData } } : {}),
          },
          include: { attachments: true },
        });
        await tx.chat.update({ where: { id: input.chatId }, data: { lastMessageAt: message.createdAt } });
        await tx.profile.update({ where: { id: profileId }, data: { lastActiveAt: new Date() } });
        return message;
      });
      const view = this.toView(created, created.attachments, profileId);
      const peer = await this.prisma.chatMember.findFirst({
        where: { chatId: input.chatId, profileId: { not: profileId } },
        select: { profileId: true },
      });
      if (peer) {
        this.realtime.emitToUser(peer.profileId, 'message.created', view);
        const peerMember = await this.prisma.chatMember.findUnique({
          where: { chatId_profileId: { chatId: input.chatId, profileId: peer.profileId } },
          select: { notificationsMuted: true },
        });
        const peerUser = await this.prisma.profile.findUnique({ where: { id: peer.profileId }, select: { userId: true } });
        if (peerUser) {
          // В payload только id: ни текста, ни вложения. Текст в push запрещён ТЗ.
          await this.notifications.notify({
            userId: peerUser.userId,
            type: 'NEW_MESSAGE',
            payload: { chatId: input.chatId, messageId: created.id },
            chatMuted: peerMember?.notificationsMuted === true,
          });
        }
      }
      return { message: view, duplicate: false };
    } catch (error) {
      // Гонка идемпотентности: параллельный запрос с тем же clientMessageId уже создал сообщение.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const dup = await this.prisma.message.findUniqueOrThrow({
          where: { chatId_clientMessageId: { chatId: input.chatId, clientMessageId: input.clientMessageId } },
          include: { attachments: true },
        });
        return { message: this.toView(dup, dup.attachments, profileId), duplicate: true };
      }
      throw error;
    }
  }

  /** История чата с курсорной пагинацией; скрытые у меня сообщения не показываются. */
  async history(userId: string, chatId: string, cursor?: string, limit = 30): Promise<{ items: MessageView[]; nextCursor: string | null }> {
    const profileId = await this.chats.myProfileId(userId);
    await this.chats.assertMember(chatId, profileId);
    const member = await this.prisma.chatMember.findUniqueOrThrow({
      where: { chatId_profileId: { chatId, profileId } },
      select: { clearedAt: true },
    });
    const take = Math.min(Math.max(limit, 1), 100);
    const rows = await this.prisma.message.findMany({
      where: {
        chatId,
        visibilities: { none: { profileId, isVisible: false } },
        ...(member.clearedAt ? { createdAt: { gt: member.clearedAt } } : {}),
        ...(cursor ? { createdAt: { lt: (await this.prisma.message.findUniqueOrThrow({ where: { id: cursor } })).createdAt } } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      include: { attachments: true },
    });
    const page = rows.slice(0, take);
    const items = page.map((m) => this.toView(m, m.attachments, profileId)).reverse();
    return { items, nextCursor: rows.length > take ? page[page.length - 1]!.id : null };
  }

  async edit(userId: string, messageId: string, text: string): Promise<MessageView> {
    const profileId = await this.chats.myProfileId(userId);
    const msg = await this.prisma.message.findUnique({ where: { id: messageId }, include: { attachments: true } });
    if (!msg) throw notFound('Сообщение');
    if (msg.senderProfileId !== profileId) throw forbidden('Редактировать можно только свои сообщения', ErrorCodes.FORBIDDEN);
    if (msg.type !== 'TEXT') throw badRequest('Редактировать можно только текстовые сообщения', ErrorCodes.VALIDATION);
    if (msg.deletedForEveryoneAt) throw badRequest('Сообщение удалено', ErrorCodes.VALIDATION);
    const clean = text.trim();
    if (!clean) throw badRequest('Пустой текст', ErrorCodes.VALIDATION);
    if (clean.length > 4000) throw badRequest('Текст длиннее 4000 символов', ErrorCodes.VALIDATION);
    const updated = await this.prisma.message.update({ where: { id: messageId }, data: { textContent: clean, editedAt: new Date() }, include: { attachments: true } });
    const view = this.toView(updated, updated.attachments, profileId);
    await this.emitToPeer(msg.chatId, profileId, 'message.updated', view);
    return view;
  }

  /** Удаление: у всех (автор) или у себя (любой участник, через MessageVisibility). */
  async delete(userId: string, messageId: string, scope: 'me' | 'everyone'): Promise<{ deleted: boolean }> {
    const profileId = await this.chats.myProfileId(userId);
    const msg = await this.prisma.message.findUnique({ where: { id: messageId } });
    if (!msg) throw notFound('Сообщение');
    await this.chats.assertMember(msg.chatId, profileId);
    if (scope === 'everyone') {
      if (msg.senderProfileId !== profileId) throw forbidden('Удалить у всех может только автор', ErrorCodes.FORBIDDEN);
      await this.prisma.message.update({ where: { id: messageId }, data: { deletedForEveryoneAt: new Date(), textContent: null } });
      await this.emitToPeer(msg.chatId, profileId, 'message.deleted', { messageId, chatId: msg.chatId, scope: 'everyone' });
      return { deleted: true };
    }
    await this.prisma.messageVisibility.upsert({
      where: { messageId_profileId: { messageId, profileId } },
      create: { messageId, profileId, isVisible: false, hiddenAt: new Date() },
      update: { isVisible: false, hiddenAt: new Date() },
    });
    return { deleted: true };
  }

  /**
   * Открыть вложение. Одноразовое медиа доступно РОВНО один раз:
   * сервер проверяет, что получатель ещё не открывал, и после отдачи аннулирует доступ.
   * Возврат второй раз → 410 Gone (запись MediaAccessEvent).
   */
  async openAttachment(userId: string, attachmentId: string): Promise<{ buffer: Buffer; mimeType: string; viewOnce: boolean }> {
    const profileId = await this.chats.myProfileId(userId);
    const attachment = await this.prisma.messageAttachment.findUnique({
      where: { id: attachmentId },
      include: { message: true },
    });
    if (!attachment) throw notFound('Вложение');
    await this.chats.assertMember(attachment.message.chatId, profileId);
    if (attachment.moderationStatus === MediaModerationStatus.REJECTED) throw forbidden('Вложение заблокировано модерацией', ErrorCodes.FORBIDDEN);

    if (attachment.viewOnce) {
      if (attachment.message.senderProfileId === profileId) {
        // Отправитель может открыть своё одноразовое до просмотра получателем.
        if (attachment.viewOnceOpenedAt) {
          throw new AppError(ErrorCodes.FORBIDDEN, 'Одноразовое медиа уже открыто', 410);
        }
      } else {
        if (attachment.viewOnceOpenedAt) {
          await this.prisma.mediaAccessEvent.create({
            data: { attachmentId: attachment.id, viewerProfileId: profileId, eventType: 'VIEW_ONCE_EXPIRED' },
          });
          throw new AppError(ErrorCodes.FORBIDDEN, 'Одноразовое медиа уже просмотрено', 410);
        }
        if (attachment.viewOnceExpiresAt && attachment.viewOnceExpiresAt < new Date()) {
          throw new AppError(ErrorCodes.FORBIDDEN, 'Срок одноразового медиа истёк', 410);
        }
        await this.prisma.$transaction([
          this.prisma.messageAttachment.update({
            where: { id: attachment.id },
            data: { viewOnceOpenedAt: new Date(), viewOnceOpenedById: profileId },
          }),
          this.prisma.mediaAccessEvent.create({
            data: { attachmentId: attachment.id, viewerProfileId: profileId, eventType: 'VIEW_ONCE_OPENED' },
          }),
        ]);
      }
    }
    const buffer = await this.storage.read(attachment.storageKey);
    return { buffer, mimeType: attachment.mimeType, viewOnce: attachment.viewOnce };
  }

  /** Получатели, которым доступно сообщение (для статусов доставки/прочтения). */
  async statuses(userId: string, chatId: string, messageIds: string[]): Promise<{ read: boolean; readAt: Date | null; member: boolean }> {
    const profileId = await this.chats.myProfileId(userId);
    const { peerProfileId } = await this.chats.assertMember(chatId, profileId);
    const peerMember = await this.prisma.chatMember.findUnique({
      where: { chatId_profileId: { chatId, profileId: peerProfileId } },
      select: { lastReadAt: true },
    });
    const messages = await this.prisma.message.findMany({
      where: { id: { in: messageIds }, chatId },
      select: { id: true, createdAt: true },
    });
    const readAt = peerMember?.lastReadAt ?? null;
    const allRead = messages.length > 0 && readAt != null && messages.every((m) => m.createdAt <= readAt);
    return { read: allRead, readAt, member: Boolean(peerMember) };
  }

  /** Редактирование видимости «у себя» реализовано в delete(scope='me') и clearHistory. */
  async setVisibility(userId: string, messageId: string, visible: boolean): Promise<{ isVisible: boolean }> {
    const profileId = await this.chats.myProfileId(userId);
    const msg = await this.prisma.message.findUnique({ where: { id: messageId } });
    if (!msg) throw notFound('Сообщение');
    await this.chats.assertMember(msg.chatId, profileId);
    await this.prisma.messageVisibility.upsert({
      where: { messageId_profileId: { messageId, profileId } },
      create: { messageId, profileId, isVisible: visible, hiddenAt: visible ? null : new Date() },
      update: { isVisible: visible, hiddenAt: visible ? null : new Date() },
    });
    return { isVisible: visible };
  }

  private async emitToPeer(chatId: string, myProfileId: string, event: string, payload: unknown): Promise<void> {
    const peer = await this.prisma.chatMember.findFirst({
      where: { chatId, profileId: { not: myProfileId } },
      select: { profileId: true },
    });
    if (peer) this.realtime.emitToUser(peer.profileId, event, payload);
  }

  private toView(
    message: { id: string; chatId: string; senderProfileId: string; type: MessageType; textContent: string | null; durationSec: number | null; createdAt: Date; editedAt: Date | null; deletedForEveryoneAt: Date | null; replyToId: string | null },
    attachments: Array<{ id: string; kind: AttachmentKind; mimeType: string; durationSec: number | null; viewOnce: boolean; viewOnceOpenedAt: Date | null }>,
    viewerProfileId: string,
  ): MessageView {
    const deleted = Boolean(message.deletedForEveryoneAt);
    return {
      id: message.id,
      chatId: message.chatId,
      senderProfileId: message.senderProfileId,
      type: message.type,
      text: deleted ? null : message.textContent,
      durationSec: message.durationSec,
      createdAt: message.createdAt,
      editedAt: message.editedAt,
      deleted,
      replyToId: message.replyToId,
      attachments: attachments.map((a) => ({
        id: a.id,
        kind: a.kind,
        url: `/api/v1/messages/attachments/${a.id}`,
        mimeType: a.mimeType,
        durationSec: a.durationSec,
        viewOnce: a.viewOnce,
        opened: Boolean(a.viewOnceOpenedAt) && message.senderProfileId !== viewerProfileId,
      })),
    };
  }

  private detectAudio(buffer: Buffer): string | null {
    if (buffer.length < 12) return null;
    if (buffer.subarray(0, 4).toString('ascii') === 'OggS') return 'audio/ogg';
    if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') return 'audio/mp4';
    if (buffer.subarray(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg';
    return null;
  }
}
