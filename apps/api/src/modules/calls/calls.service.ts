import { Injectable, Logger } from "@nestjs/common";
import { CallStatus, CallType } from "@prisma/client";
import { AuditService } from "../../common/audit/audit.service";
import {
  AppError,
  ErrorCodes,
  badRequest,
  forbidden,
  notFound,
} from "../../common/errors/app-error";
import { PrismaService } from "../../prisma/prisma.service";
import { ChatsService } from "../chats/chats.service";
import { LiveKitService } from "./livekit.service";
import { RealtimeService } from "../../realtime/realtime.service";

/**
 * Звонки. Правила ТЗ:
 * - звонок возможен только после согласия ОБОИХ (CallConsent);
 * - инициировать можно только в DIRECT-чате (мэтч), участник чата;
 * - токены LiveKit выдаёт только сервер; секрет клиенту не отдаётся;
 * - каждый переход статуса фиксируется, аудит без ПДн.
 */
@Injectable()
export class CallsService {
  private readonly logger = new Logger(CallsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly chats: ChatsService,
    private readonly livekit: LiveKitService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeService,
  ) {}

  async setConsent(
    userId: string,
    chatId: string,
    granted: boolean,
  ): Promise<{ status: string }> {
    const profileId = await this.chats.myProfileId(userId);
    await this.chats.assertMember(chatId, profileId);
    const now = new Date();
    const consent = await this.prisma.callConsent.upsert({
      where: { chatId_profileId: { chatId, profileId } },
      create: {
        chatId,
        profileId,
        status: granted ? "GRANTED" : "REVOKED",
        grantedAt: granted ? now : null,
        revokedAt: granted ? null : now,
      },
      update: {
        status: granted ? "GRANTED" : "REVOKED",
        grantedAt: granted ? now : null,
        revokedAt: granted ? null : now,
      },
    });
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: granted ? "call.consent_granted" : "call.consent_revoked",
      targetType: "chat",
      targetId: chatId,
    });
    return { status: consent.status };
  }

  async getConsents(userId: string, chatId: string) {
    const profileId = await this.chats.myProfileId(userId);
    const { peerProfileId } = await this.chats.assertMember(chatId, profileId);
    const [mine, peers] = await Promise.all([
      this.prisma.callConsent.findUnique({
        where: { chatId_profileId: { chatId, profileId } },
      }),
      this.prisma.callConsent.findUnique({
        where: { chatId_profileId: { chatId, profileId: peerProfileId } },
      }),
    ]);
    const canCall =
      mine?.status === "GRANTED" &&
      peers?.status === "GRANTED" &&
      this.livekit.configured;
    return {
      myStatus: mine?.status ?? "UNKNOWN",
      peerStatus: peers?.status ?? "UNKNOWN",
      canCall,
      livekitConfigured: this.livekit.configured,
    };
  }

  /** Инициировать звонок. Согласие обоих обязательно. */
  async start(
    userId: string,
    chatId: string,
    type: CallType,
  ): Promise<{
    callId: string;
    status: CallStatus;
    roomName: string | null;
    token: string | null;
    serverUrl: string | null;
  }> {
    const profileId = await this.chats.myProfileId(userId);
    const { peerProfileId } = await this.chats.assertMember(chatId, profileId);

    const [mine, peers] = await Promise.all([
      this.prisma.callConsent.findUnique({
        where: { chatId_profileId: { chatId, profileId } },
      }),
      this.prisma.callConsent.findUnique({
        where: { chatId_profileId: { chatId, profileId: peerProfileId } },
      }),
    ]);
    if (mine?.status !== "GRANTED" || peers?.status !== "GRANTED") {
      throw forbidden(
        "Звонок возможен только при согласии обоих участников",
        ErrorCodes.FORBIDDEN,
      );
    }

    const roomName = `lf-${chatId.replace(/-/g, "").slice(0, 20)}-${Date.now()}`;
    const call = await this.prisma.callSession.create({
      data: {
        chatId,
        initiatorProfileId: profileId,
        recipientProfileId: peerProfileId,
        type,
        status: CallStatus.REQUESTED,
        liveKitRoomName: roomName,
      },
    });
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: "call.started",
      targetType: "call_session",
      targetId: call.id,
      metadata: { type },
    });
    this.realtime.emitToUser(peerProfileId, "call.incoming", {
      callId: call.id,
      chatId,
      type,
      fromProfileId: profileId,
      status: call.status,
    });

    // Токен выдаётся только при настроенном LiveKit; иначе звонок честно не «звонит»,
    // но сессия зафиксирована со статусом REQUESTED и клиент получает PROVIDER_NOT_CONFIGURED при /token.
    if (!this.livekit.configured) {
      return {
        callId: call.id,
        status: call.status,
        roomName: null,
        token: null,
        serverUrl: null,
      };
    }
    const token = this.livekit.issueToken(roomName, profileId);
    return {
      callId: call.id,
      status: call.status,
      roomName,
      token: token.token,
      serverUrl: token.serverUrl,
    };
  }

  /** Принять звонок (получатель): статус ACCEPTED, получатель получает свой токен. */
  async accept(
    userId: string,
    callId: string,
  ): Promise<{
    status: CallStatus;
    token: string | null;
    serverUrl: string | null;
  }> {
    const profileId = await this.chats.myProfileId(userId);
    const call = await this.prisma.callSession.findUnique({
      where: { id: callId },
    });
    if (!call) throw notFound("Звонок");
    await this.chats.assertMember(call.chatId, profileId);
    if (call.recipientProfileId !== profileId)
      throw forbidden(
        "Принять звонок может только получатель",
        ErrorCodes.FORBIDDEN,
      );
    if (call.status !== "REQUESTED")
      throw badRequest(
        `Звонок в статусе ${call.status}`,
        ErrorCodes.VALIDATION,
      );

    const updated = await this.prisma.callSession.update({
      where: { id: call.id },
      data: { status: CallStatus.ACCEPTED, answeredAt: new Date() },
    });
    let token: string | null = null;
    let serverUrl: string | null = null;
    if (this.livekit.configured && updated.liveKitRoomName) {
      const t = this.livekit.issueToken(updated.liveKitRoomName, profileId);
      token = t.token;
      serverUrl = t.serverUrl;
    }
    this.realtime.emitToUser(call.initiatorProfileId, "call.status", {
      callId: call.id,
      status: updated.status,
    });
    return { status: updated.status, token, serverUrl };
  }

  /** Отклонить/завершить/отменить — фиксируем причину, аудит. */
  async finish(
    userId: string,
    callId: string,
    status: "REJECTED" | "CANCELLED" | "MISSED" | "ENDED",
    reason?: string,
  ): Promise<{ status: CallStatus }> {
    const profileId = await this.chats.myProfileId(userId);
    const call = await this.prisma.callSession.findUnique({
      where: { id: callId },
    });
    if (!call) throw notFound("Звонок");
    await this.chats.assertMember(call.chatId, profileId);
    if (
      call.initiatorProfileId !== profileId &&
      call.recipientProfileId !== profileId
    ) {
      throw forbidden("Не участник звонка", ErrorCodes.FORBIDDEN);
    }
    if (
      ["ENDED", "REJECTED", "CANCELLED", "MISSED", "FAILED"].includes(
        call.status,
      )
    ) {
      throw badRequest(
        `Звонок уже завершён (${call.status})`,
        ErrorCodes.VALIDATION,
      );
    }
    // REJECTED/MISSED — только получатель; CANCELLED — инициатор; ENDED — любой участник.
    if (
      (status === "REJECTED" || status === "MISSED") &&
      call.recipientProfileId !== profileId
    ) {
      throw forbidden(
        "Отклонить звонок может только получатель",
        ErrorCodes.FORBIDDEN,
      );
    }
    if (status === "CANCELLED" && call.initiatorProfileId !== profileId) {
      throw forbidden(
        "Отменить звонок может только инициатор",
        ErrorCodes.FORBIDDEN,
      );
    }
    const updated = await this.prisma.callSession.update({
      where: { id: call.id },
      data: {
        status: status as CallStatus,
        endedAt: new Date(),
        endReason: reason ?? null,
      },
    });
    await this.audit.log({
      actorType: "USER",
      actorId: userId,
      action: `call.${status.toLowerCase()}`,
      targetType: "call_session",
      targetId: call.id,
    });
    this.realtime.emitToProfiles(
      [call.initiatorProfileId, call.recipientProfileId],
      "call.status",
      {
        callId: call.id,
        status: updated.status,
      },
    );
    return { status: updated.status };
  }

  /** История звонков чата. */
  async history(userId: string, chatId: string, limit = 20) {
    const profileId = await this.chats.myProfileId(userId);
    await this.chats.assertMember(chatId, profileId);
    return this.prisma.callSession.findMany({
      where: { chatId },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 50),
      select: {
        id: true,
        type: true,
        status: true,
        createdAt: true,
        answeredAt: true,
        endedAt: true,
        endReason: true,
        initiatorProfileId: true,
      },
    });
  }

  /** Токен для текущего звонка (только участник, только пока звонок активен). */
  async token(
    userId: string,
    callId: string,
  ): Promise<{ token: string; serverUrl: string }> {
    const profileId = await this.chats.myProfileId(userId);
    const call = await this.prisma.callSession.findUnique({
      where: { id: callId },
    });
    if (!call) throw notFound("Звонок");
    await this.chats.assertMember(call.chatId, profileId);
    if (
      call.initiatorProfileId !== profileId &&
      call.recipientProfileId !== profileId
    )
      throw forbidden("Не участник звонка", ErrorCodes.FORBIDDEN);
    if (!["REQUESTED", "ACCEPTED"].includes(call.status))
      throw badRequest("Звонок не активен", ErrorCodes.VALIDATION);
    if (!call.liveKitRoomName)
      throw new AppError(
        ErrorCodes.PROVIDER_NOT_CONFIGURED,
        "LiveKit не настроен",
        503,
      );
    const t = this.livekit.issueToken(call.liveKitRoomName, profileId);
    return { token: t.token, serverUrl: t.serverUrl };
  }
}
