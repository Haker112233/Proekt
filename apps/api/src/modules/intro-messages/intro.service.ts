import { Injectable, Logger } from "@nestjs/common";
import {
  IntroMessage,
  IntroMessageStatus,
  MessageType,
  Prisma,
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
import { MediaStorageService } from "../media/media-storage.service";

export const INTRO_MAX_TEXT = 500;
export const INTRO_MAX_SECONDS = 300;

export interface IntroInput {
  targetProfileId: string;
  type: "TEXT" | "VOICE" | "VIDEO_CIRCLE";
  text?: string;
  idempotencyKey: string;
  file?: { buffer: Buffer; declaredMime: string; durationSec?: number };
}

/**
 * Вступительные сообщения (одно на пару, навсегда).
 * Правила ТЗ:
 * - вступительное можно отправить только с лайком, до мэтча;
 * - одно сообщение на пару from→to; отмена лайка и повторный лайк НЕ дают новый шанс
 *   (уникальность @@unique([fromProfileId, toProfileId]) + idempotencyKey);
 * - статусы: PENDING → ACCEPTED_WAITING_RECIPIENT / DECLINED / IGNORED / REPLIED / BLOCKED / REPORTED;
 * - гонки: вставка ловится Prisma P2002 и возвращается уже существующее сообщение (идемпотентность).
 */
@Injectable()
export class IntroService {
  private readonly logger = new Logger(IntroService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: MediaStorageService,
    private readonly audit: AuditService,
  ) {}

  private async myProfileId(userId: string): Promise<string> {
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!profile)
      throw badRequest("Сначала заполните анкету", ErrorCodes.VALIDATION);
    return profile.id;
  }

  private async assertPrivacyAllows(
    targetProfileId: string,
    fromProfileId: string,
  ): Promise<void> {
    const target = await this.prisma.profile.findUnique({
      where: { id: targetProfileId },
      include: { user: { select: { status: true, privacySettings: true } } },
    });
    if (!target || target.user.status !== "ACTIVE") throw notFound("Анкета");
    const privacy = target!.user.privacySettings;
    if (privacy && !privacy.acceptIntroMessages) {
      throw forbidden(
        "Пользователь отключил вступительные сообщения",
        ErrorCodes.FORBIDDEN,
      );
    }
    if (
      privacy?.introFromVerifiedOnly &&
      !(await this.amVerifed(fromProfileId))
    ) {
      throw forbidden(
        "Вступительные сообщения только от верифицированных пользователей",
        ErrorCodes.FORBIDDEN,
      );
    }
  }

  private async amVerifed(profileId: string): Promise<boolean> {
    const p = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: { isVerified: true },
    });
    return Boolean(p?.isVerified);
  }

  /**
   * Отправить вступительное вместе с лайком. Если лайк уже стоял — вступление всё ещё
   * можно отправить (пока мэтча нет и вступления не было).
   */
  async send(
    userId: string,
    input: IntroInput,
  ): Promise<{ intro: IntroMessage; created: boolean; matched: boolean }> {
    const fromProfileId = await this.myProfileId(userId);
    if (input.targetProfileId === fromProfileId)
      throw badRequest(
        "Нельзя отправить вступительное себе",
        ErrorCodes.VALIDATION,
      );
    await this.assertPrivacyAllows(input.targetProfileId, fromProfileId);

    // Идемпотентность по ключу: повторный запрос с тем же ключом возвращает тот же результат.
    const existingByKey = await this.prisma.introMessage.findUnique({
      where: {
        fromProfileId_idempotencyKey: {
          fromProfileId,
          idempotencyKey: input.idempotencyKey,
        },
      },
    });
    if (existingByKey) {
      return { intro: existingByKey, created: false, matched: false };
    }

    // Одно вступление на пару — навсегда.
    const existingPair = await this.prisma.introMessage.findUnique({
      where: {
        fromProfileId_toProfileId: {
          fromProfileId,
          toProfileId: input.targetProfileId,
        },
      },
    });
    if (existingPair) {
      throw new AppError(
        ErrorCodes.CONFLICT,
        "Вступительное сообщение этой паре уже отправлялось (одно на пару)",
        409,
      );
    }

    // Мэтч уже есть? Вступление до мэтча — после мэтча общение идёт в чате.
    const [a, b] = [fromProfileId, input.targetProfileId].sort();
    const match = await this.prisma.match.findUnique({
      where: { profileAId_profileBId: { profileAId: a, profileBId: b } },
    });
    if (match && match.status === "ACTIVE") {
      throw badRequest("Вы уже в мэтче — пишите в чате", ErrorCodes.VALIDATION);
    }

    // Валидация контента.
    let storageKey: string | null = null;
    let mimeType: string | null = null;
    let durationSec: number | null = null;
    let textContent: string | null = null;
    if (input.type === "TEXT") {
      textContent = input.text?.trim() ?? "";
      if (!textContent)
        throw badRequest(
          "Пустое вступительное сообщение",
          ErrorCodes.VALIDATION,
        );
      if (textContent.length > INTRO_MAX_TEXT) {
        throw badRequest(
          `Текст вступительного не должен превышать ${INTRO_MAX_TEXT} символов`,
          ErrorCodes.VALIDATION,
        );
      }
    } else {
      if (!input.file)
        throw badRequest(
          "Для голосового/видео нужен файл",
          ErrorCodes.VALIDATION,
        );
      if ((input.file.durationSec ?? 0) > INTRO_MAX_SECONDS) {
        throw badRequest(
          `Голосовое/видео не длиннее ${INTRO_MAX_SECONDS} секунд`,
          ErrorCodes.VALIDATION,
        );
      }
      const mime =
        input.type === "VOICE"
          ? this.detectAudio(input.file.buffer)
          : this.storage.detectVideoMime(input.file.buffer);
      if (!mime)
        throw badRequest(
          "Содержимое файла не соответствует формату",
          ErrorCodes.VALIDATION,
        );
      const stored = await this.storage.save(
        input.file.buffer,
        mime,
        mime.includes("mp4")
          ? ".m4a"
          : input.type === "VOICE"
            ? ".ogg"
            : ".mp4",
      );
      storageKey = stored.key;
      mimeType = mime;
      durationSec = input.file.durationSec ?? null;
      if (input.text?.trim()) {
        textContent = input.text.trim().slice(0, INTRO_MAX_TEXT);
      }
    }

    // Лайк ставится тем же действием (правило: вступление — только с лайком).
    let like = await this.prisma.like.findFirst({
      where: {
        fromProfileId,
        toProfileId: input.targetProfileId,
        status: "ACTIVE",
      },
    });
    if (!like) {
      try {
        like = await this.prisma.like.create({
          data: {
            fromProfileId,
            toProfileId: input.targetProfileId,
            status: "ACTIVE",
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          like = await this.prisma.like.findFirstOrThrow({
            where: {
              fromProfileId,
              toProfileId: input.targetProfileId,
              status: "ACTIVE",
            },
          });
        } else {
          throw error;
        }
      }
    }

    let intro: IntroMessage;
    try {
      intro = await this.prisma.introMessage.create({
        data: {
          likeId: like.id,
          fromProfileId,
          toProfileId: input.targetProfileId,
          type:
            input.type === "TEXT"
              ? MessageType.TEXT
              : input.type === "VOICE"
                ? MessageType.VOICE
                : MessageType.VIDEO,
          textContent,
          storageKey,
          mimeType,
          durationSec,
          idempotencyKey: input.idempotencyKey,
          status: IntroMessageStatus.PENDING,
        },
      });
    } catch (error) {
      if (storageKey) await this.storage.remove(storageKey);
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        // Гонка: параллельный запрос создал вступление для этой пары.
        const pair = await this.prisma.introMessage.findUnique({
          where: {
            fromProfileId_toProfileId: {
              fromProfileId,
              toProfileId: input.targetProfileId,
            },
          },
        });
        if (pair)
          throw new AppError(
            ErrorCodes.CONFLICT,
            "Вступительное сообщение этой паре уже отправлялось (одно на пару)",
            409,
          );
        const byKey = await this.prisma.introMessage.findUnique({
          where: {
            fromProfileId_idempotencyKey: {
              fromProfileId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (byKey) return { intro: byKey, created: false, matched: false };
      }
      throw error;
    }

    // Взаимность могла возникнуть, пока шли проверки → попробуем мэтч.
    const reciprocal = await this.prisma.like.findFirst({
      where: {
        fromProfileId: input.targetProfileId,
        toProfileId: fromProfileId,
        status: "ACTIVE",
      },
    });
    if (reciprocal) {
      await this.audit.log({
        actorType: "USER",
        actorId: userId,
        action: "intro.send_matched_race",
        targetType: "profile",
        targetId: input.targetProfileId,
      });
    }
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: "intro.created",
      targetType: "intro_message",
      targetId: intro.id,
    });
    return { intro, created: true, matched: Boolean(reciprocal) };
  }

  /** Проверка доступа к вступлению для получателя (для сценария accept в контроллере). */
  async getForRecipient(
    userId: string,
    introId: string,
  ): Promise<IntroMessage> {
    const myProfileId = await this.myProfileId(userId);
    const intro = await this.prisma.introMessage.findUnique({
      where: { id: introId },
    });
    if (!intro) throw notFound("Вступительное");
    if (intro.toProfileId !== myProfileId)
      throw forbidden("Это не ваше входящее вступление", ErrorCodes.FORBIDDEN);
    if (intro.status !== IntroMessageStatus.PENDING) {
      throw badRequest(
        `Нельзя принять вступление со статусом ${intro.status}`,
        ErrorCodes.VALIDATION,
      );
    }
    return intro;
  }

  /** Отметить вступление принятым (после ответного лайка, создавшего мэтч/чат). */
  async markAccepted(introId: string): Promise<IntroMessage> {
    return this.prisma.introMessage.update({
      where: { id: introId },
      data: {
        status: IntroMessageStatus.REPLIED,
        recipientDecidedAt: new Date(),
        repliedAt: new Date(),
      },
    });
  }

  /** Отклонить / проигнорировать / отметить. */
  async decide(
    userId: string,
    introId: string,
    status: "DECLINED" | "IGNORED" | "REPORTED" | "BLOCKED",
  ): Promise<IntroMessage> {
    const myProfileId = await this.myProfileId(userId);
    const intro = await this.prisma.introMessage.findUnique({
      where: { id: introId },
    });
    if (!intro) throw notFound("Вступительное");
    if (intro.toProfileId !== myProfileId)
      throw forbidden("Это не ваше входящее вступление", ErrorCodes.FORBIDDEN);
    const decidable: IntroMessageStatus[] = [
      IntroMessageStatus.PENDING,
      IntroMessageStatus.ACCEPTED_WAITING_RECIPIENT,
    ];
    if (!decidable.includes(intro.status)) {
      throw badRequest(
        `Нельзя изменить вступление со статусом ${intro.status}`,
        ErrorCodes.VALIDATION,
      );
    }
    const updated = await this.prisma.introMessage.update({
      where: { id: intro.id },
      data: {
        status: status as IntroMessageStatus,
        recipientDecidedAt: new Date(),
      },
    });
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: `intro.${status.toLowerCase()}`,
      targetType: "intro_message",
      targetId: intro.id,
    });
    return updated;
  }

  /** Мои входящие вступления (со статусами). */
  async incoming(userId: string, status?: IntroMessageStatus, limit = 20) {
    const myProfileId = await this.myProfileId(userId);
    return this.prisma.introMessage.findMany({
      where: { toProfileId: myProfileId, ...(status ? { status } : {}) },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: {
        from: {
          select: {
            id: true,
            displayName: true,
            cityName: true,
            isVerified: true,
            mainPhotoId: true,
          },
        },
      },
    });
  }

  async outgoing(userId: string, limit = 20) {
    const myProfileId = await this.myProfileId(userId);
    return this.prisma.introMessage.findMany({
      where: { fromProfileId: myProfileId },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        toProfileId: true,
        type: true,
        status: true,
        createdAt: true,
        repliedAt: true,
      },
    });
  }

  /** Получить медиа вступления (только получатель или отправитель). */
  async readMedia(
    userId: string,
    introId: string,
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const myProfileId = await this.myProfileId(userId);
    const intro = await this.prisma.introMessage.findUnique({
      where: { id: introId },
    });
    if (!intro || !intro.storageKey) throw notFound("Медиа вступления");
    if (
      intro!.fromProfileId !== myProfileId &&
      intro!.toProfileId !== myProfileId
    ) {
      throw forbidden("Нет доступа к медиа", ErrorCodes.FORBIDDEN);
    }
    return {
      buffer: await this.storage.read(intro!.storageKey!),
      mimeType: intro!.mimeType ?? "application/octet-stream",
    };
  }

  private detectAudio(buffer: Buffer): string | null {
    if (buffer.length < 12) return null;
    if (buffer.subarray(0, 4).toString("ascii") === "OggS") return "audio/ogg";
    if (buffer.subarray(4, 8).toString("ascii") === "ftyp") return "audio/mp4";
    if (buffer.subarray(0, 3).toString("ascii") === "ID3") return "audio/mpeg";
    return null;
  }
}
