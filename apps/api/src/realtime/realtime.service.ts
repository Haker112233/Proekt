import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import type { Server } from "socket.io";

export interface RealtimeEnvelope<T = unknown> {
  event: string;
  requestId?: string;
  ts: string;
  payload: T;
}

/**
 * Шина realtime-событий. REST-обработчики публикуют события через этот сервис,
 * WebSocket-шлюз доставляет их в комнаты пользователей.
 * Без запущенного шлюза (юнит-тесты/CLI) публикация — no-op с debug-логом.
 * Масштабирование на несколько инстансов требует Redis-адаптера (Этап 13).
 */
@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private server: Server | null = null;

  attach(server: Server): void {
    this.server = server;
    this.logger.log("Realtime gateway attached");
  }

  detach(): void {
    this.server = null;
  }

  async onModuleDestroy(): Promise<void> {
    this.server = null;
  }

  emitToUser<T>(profileId: string, event: string, payload: T): void {
    if (!this.server) return;
    this.server
      .to(`user:${profileId}`)
      .emit(event, this.envelope(event, payload));
  }

  emitToProfiles<T>(profileIds: string[], event: string, payload: T): void {
    for (const id of profileIds) this.emitToUser(id, event, payload);
  }

  private envelope<T>(event: string, payload: T): RealtimeEnvelope<T> {
    return { event, ts: new Date().toISOString(), payload };
  }
}
