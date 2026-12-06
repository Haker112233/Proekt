import { Logger, UseGuards } from "@nestjs/common";
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import type { Server, Socket } from "socket.io";
import { TokenService } from "../modules/auth/token.service";
import { ChatsService } from "../modules/chats/chats.service";
import { PrismaService } from "../prisma/prisma.service";
import { RealtimeService } from "./realtime.service";

interface AuthedSocket extends Socket {
  data: {
    profileId?: string;
    userId?: string;
    seenEventIds?: Set<string>;
  };
}

/**
 * WebSocket-шлюз (Socket.IO, namespace /ws).
 * Авторизация — при handshake: access-токен в `auth.token` (предпочтительно) или query.
 * Неавторизованное соединение немедленно закрывается.
 * События от клиента: chat.typing, chat.recording (проверка членства), ping.
 * События сервера: message.created/updated/deleted/read, chat.typing/recording,
 * user.presence, like.created, match.created, call.incoming/status, notification.created.
 * Дедупликация: повторный eventId от одного сокета игнорируется (offline-queue клиентов).
 * Resync: после переподключения клиент запрашивает историю по REST (источник истины).
 */
@WebSocketGateway({
  namespace: "/ws",
  cors: { origin: true, credentials: true },
  transports: ["websocket", "polling"],
})
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly tokens: TokenService,
    private readonly chats: ChatsService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Авторизация выполняется в namespace-миддлваре — ДО события connect,
   * поэтому клиент не может отправить событие «раньше», чем соединение авторизовано.
   */
  afterInit(server: Server): void {
    this.realtime.attach(server);
    server.use(async (socket: AuthedSocket, next: (err?: Error) => void) => {
      try {
        const token = this.extractToken(socket);
        const payload = token
          ? await this.tokens.verifyAccessToken(token)
          : null;
        if (!payload) {
          socket.emit("auth.error", {
            code: "UNAUTHORIZED",
            message: "Требуется действующий access-токен",
          });
          next(new Error("UNAUTHORIZED"));
          return;
        }
        const profile = await this.prisma.profile.findUnique({
          where: { userId: payload.userId },
          select: { id: true, user: { select: { status: true } } },
        });
        if (
          !profile ||
          profile.user.status === "BLOCKED" ||
          profile.user.status === "DELETED"
        ) {
          socket.emit("auth.error", {
            code: "ACCOUNT_UNAVAILABLE",
            message: "Аккаунт недоступен",
          });
          next(new Error("ACCOUNT_UNAVAILABLE"));
          return;
        }
        socket.data.profileId = profile.id;
        socket.data.userId = payload.userId;
        socket.data.seenEventIds = new Set();
        next();
      } catch {
        socket.emit("auth.error", {
          code: "UNAUTHORIZED",
          message: "Требуется действующий access-токен",
        });
        next(new Error("UNAUTHORIZED"));
      }
    });
  }

  async handleConnection(client: AuthedSocket): Promise<void> {
    const profileId = client.data.profileId;
    if (!profileId) {
      client.disconnect(true);
      return;
    }
    await client.join(`user:${profileId}`);
    client.emit("connected", {
      profileId,
      serverTime: new Date().toISOString(),
    });
  }

  handleDisconnect(client: AuthedSocket): void {
    void client;
  }

  @SubscribeMessage("chat.typing")
  async onTyping(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() body: { chatId?: string; eventId?: string },
  ) {
    return this.broadcastChatSignal(client, body, "chat.typing");
  }

  @SubscribeMessage("chat.recording")
  async onRecording(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() body: { chatId?: string; eventId?: string },
  ) {
    return this.broadcastChatSignal(client, body, "chat.recording");
  }

  @SubscribeMessage("ping")
  onPing() {
    return { pong: new Date().toISOString() };
  }

  private async broadcastChatSignal(
    client: AuthedSocket,
    body: { chatId?: string; eventId?: string },
    event: string,
  ) {
    const profileId = client.data.profileId;
    if (!profileId) return { ok: false, code: "UNAUTHORIZED" };
    if (!body?.chatId) return { ok: false, code: "CHAT_REQUIRED" };
    // Дедупликация: один и тот же eventId от сокета обрабатываем один раз.
    if (body.eventId) {
      if (client.data.seenEventIds!.has(body.eventId))
        return { ok: true, duplicate: true };
      client.data.seenEventIds!.add(body.eventId);
      if (client.data.seenEventIds!.size > 500) {
        const first = client.data.seenEventIds!.values().next().value;
        if (first) client.data.seenEventIds!.delete(first);
      }
    }
    try {
      const { peerProfileId } = await this.chats.assertMember(
        body.chatId,
        profileId,
      );
      this.realtime.emitToUser(peerProfileId, event, {
        chatId: body.chatId,
        fromProfileId: profileId,
        active: true,
        ts: new Date().toISOString(),
      });
      return { ok: true };
    } catch {
      return { ok: false, code: "FORBIDDEN" };
    }
  }

  private extractToken(client: Socket): string | null {
    const fromAuth = (client.handshake.auth as { token?: string } | undefined)
      ?.token;
    if (typeof fromAuth === "string" && fromAuth)
      return fromAuth.replace(/^Bearer\s+/i, "");
    const fromQuery = client.handshake.query?.token;
    if (typeof fromQuery === "string" && fromQuery)
      return fromQuery.replace(/^Bearer\s+/i, "");
    return null;
  }
}
