import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { MediaStorageService } from "../media/media-storage.service";
import {
  ErrorCodes,
  badRequest,
  conflict,
  forbidden,
  notFound,
} from "../../common/errors/app-error";

/**
 * Верификация профиля (значок «проверен»).
 *
 * ЧЕСТНО: биометрическое сравнение селфи с фото НЕ выполняется — нет правового решения (Q7)
 * и провайдера. Реализован безопасный ручной контур:
 *
 * 1. Пользователь отправляет селфи-снимок (поза с жестом, чтобы снизить использование чужих фото).
 * 2. Заявка попадает в очередь модерации (`VERIFICATION`-очередь админки).
 * 3. Сотрудник (MODERATOR+) вручную решает APPROVED/REJECTED.
 * 4. При одобрении `Profile.isVerified = true`; при отклонении — причина пользователю.
 *
 * Селфи хранится локально (local-dev), удаляется при решении. Сроки хранения биометрии — не
 * определены юридически, поэтому снимок не используется для обучения и удаляется после решения.
 */
const SELFIE_MAX_AGE_DAYS = 30;

@Injectable()
export class VerificationService {
  private readonly logger = new Logger(VerificationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaStorageService,
  ) {}

  private async myProfile(userId: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { id: true, isPaused: true },
    });
    if (!profile)
      throw badRequest("Сначала заполните анкету", ErrorCodes.VALIDATION);
    return profile;
  }

  async status(userId: string) {
    const profile = await this.myProfile(userId);
    const current = await this.prisma.verificationRequest.findFirst({
      where: {
        userId,
        status: { in: ["PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED"] },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        status: true,
        type: true,
        createdAt: true,
        decidedAt: true,
        reviewerNote: true,
        expiresAt: true,
      },
    });
    return {
      isVerified: (await this.prisma.profile.findUnique({
        where: { id: profile.id },
        select: { isVerified: true },
      }))!.isVerified,
      request: current
        ? {
            id: current.id,
            status: current.status,
            type: current.type,
            submittedAt: current.createdAt.toISOString(),
            decidedAt: current.decidedAt?.toISOString() ?? null,
            reviewerNote:
              current.status === "REJECTED" ? current.reviewerNote : null,
          }
        : null,
      selfiePolicy: {
        storage: "local-dev",
        deletedAfterDecision: true,
        biometricMatching: false,
        note: "Ручная проверка модератором. Автоматическое сравнение лиц не выполняется.",
      },
    };
  }

  /** Подать заявку с селфи. Повторная заявка при активной — 409. */
  async submit(userId: string, file: { buffer: Buffer; declaredMime: string }) {
    const profile = await this.myProfile(userId);
    const mime = this.media.detectImageMime(file.buffer);
    if (
      !mime ||
      (file.declaredMime && !mime.startsWith(file.declaredMime.split("/")[0]))
    ) {
      throw badRequest(
        "Селфи должно быть JPEG/PNG/WEBP",
        ErrorCodes.VALIDATION,
      );
    }
    const active = await this.prisma.verificationRequest.findFirst({
      where: { userId, status: { in: ["PENDING", "UNDER_REVIEW"] } },
      select: { id: true },
    });
    if (active)
      throw conflict("Заявка уже на рассмотрении", ErrorCodes.CONFLICT);

    const stored = await this.media.save(
      file.buffer,
      mime,
      mime === "image/png" ? ".png" : mime === "image/webp" ? ".webp" : ".jpg",
    );
    const request = await this.prisma.verificationRequest.create({
      data: {
        userId,
        profileId: profile.id,
        type: "SELFIE_SIMILARITY",
        status: "PENDING",
        selfieStorageKey: stored.key,
        expiresAt: new Date(
          Date.now() + SELFIE_MAX_AGE_DAYS * 24 * 3600 * 1000,
        ),
      },
      select: { id: true, status: true, createdAt: true },
    });
    this.logger.log(`Verification requested user=${userId}`);
    return {
      requestId: request.id,
      status: request.status,
      submittedAt: request.createdAt.toISOString(),
    };
  }

  /** Отозвать заявку, пока она не рассмотрена. */
  async withdraw(userId: string) {
    const active = await this.prisma.verificationRequest.findFirst({
      where: { userId, status: { in: ["PENDING", "UNDER_REVIEW"] } },
    });
    if (!active) throw notFound("Заявка");
    await this.removeSelfie(active.selfieStorageKey);
    await this.prisma.verificationRequest.update({
      where: { id: active.id },
      data: { status: "EXPIRED", selfieStorageKey: null },
    });
    return { withdrawn: true };
  }

  // ───────────── Модерация ─────────────

  async queue(limit = 50) {
    const rows = await this.prisma.verificationRequest.findMany({
      where: {
        status: { in: ["PENDING", "UNDER_REVIEW"] },
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "asc" },
      take: Math.min(limit, 100),
      select: {
        id: true,
        createdAt: true,
        status: true,
        type: true,
        profile: {
          select: {
            id: true,
            displayName: true,
            photos: {
              orderBy: { sortOrder: "asc" },
              take: 3,
              select: { id: true },
            },
          },
        },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      submittedAt: r.createdAt.toISOString(),
      status: r.status,
      type: r.type,
      profileId: r.profile.id,
      displayName: r.profile.displayName,
      photoIds: r.profile.photos.map((p) => p.id),
    }));
  }

  /** Селфи доступно только модератору (не пользователю). */
  async selfie(requestId: string) {
    const request = await this.prisma.verificationRequest.findUnique({
      where: { id: requestId },
      select: { selfieStorageKey: true, status: true },
    });
    if (!request || !request.selfieStorageKey) throw notFound("Селфи");
    return this.media.read(request.selfieStorageKey);
  }

  async decide(
    staffUserId: string,
    requestId: string,
    approve: boolean,
    note?: string,
  ) {
    const request = await this.prisma.verificationRequest.findUnique({
      where: { id: requestId },
      include: { profile: { select: { id: true, isVerified: true } } },
    });
    if (!request) throw notFound("Заявка");
    if (!["PENDING", "UNDER_REVIEW"].includes(request.status))
      throw conflict("Заявка уже рассмотрена", ErrorCodes.CONFLICT);
    if (
      request.expiresAt &&
      request.expiresAt.getTime() < Date.now() &&
      approve
    ) {
      throw forbidden(
        "Срок заявки истёк: попросите пользователя отправить селфи заново",
        ErrorCodes.VALIDATION,
      );
    }

    await this.prisma.$transaction([
      this.prisma.verificationRequest.update({
        where: { id: request.id },
        data: {
          status: approve ? "APPROVED" : "REJECTED",
          reviewedByStaffId: staffUserId,
          reviewerNote: note?.trim() || null,
          decidedAt: new Date(),
          selfieStorageKey: null,
        },
      }),
      this.prisma.profile.update({
        where: { id: request.profile.id },
        data: { isVerified: approve },
      }),
    ]);
    // Биометрия не хранится после решения.
    await this.removeSelfie(request.selfieStorageKey);
    this.logger.log(
      `Verification ${approve ? "approved" : "rejected"} request=${requestId} by staff=${staffUserId}`,
    );
    return {
      requestId,
      status: approve ? "APPROVED" : "REJECTED",
      isVerified: approve,
    };
  }

  private async removeSelfie(key: string | null) {
    if (!key) return;
    try {
      await this.media.remove(key);
    } catch (error) {
      this.logger.warn(
        `Selfie remove failed key=${key}: ${(error as Error).message}`,
      );
    }
  }
}
