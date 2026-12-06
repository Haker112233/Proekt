import { Injectable, Logger } from "@nestjs/common";
import * as jwt from "jsonwebtoken";
import { AppError, ErrorCodes } from "../../common/errors/app-error";

export interface LiveKitToken {
  token: string;
  roomName: string;
  /** URL сервера LiveKit для клиента (не секрет). */
  serverUrl: string;
}

/**
 * LiveKit: токены доступа к комнате.
 * Секрет (LIVEKIT_API_SECRET) НИКОГДА не отдаётся клиенту; клиент получает только
 * подписанный short-lived JWT и URL сервера.
 * Реальный LiveKit-сервер не развёрнут и не оплачен (Q10/Q11): без ключей сервис честно
 * отвечает PROVIDER_NOT_CONFIGURED, а не имитирует звонок.
 */
@Injectable()
export class LiveKitService {
  private readonly logger = new Logger(LiveKitService.name);

  private keys(): {
    apiKey: string;
    apiSecret: string;
    serverUrl: string;
  } | null {
    const apiKey = process.env.LIVEKIT_API_KEY;
    const apiSecret = process.env.LIVEKIT_API_SECRET;
    const serverUrl = process.env.LIVEKIT_URL;
    if (!apiKey || !apiSecret || !serverUrl) return null;
    return { apiKey, apiSecret, serverUrl };
  }

  get configured(): boolean {
    return this.keys() !== null;
  }

  /**
   * Выдать JWT для комнаты. Только сервер; токен короткоживущий (10 минут) и
   * содержит только имя комнаты и идентичность участника.
   */
  issueToken(roomName: string, identity: string, ttlSec = 600): LiveKitToken {
    const keys = this.keys();
    if (!keys) {
      throw new AppError(
        ErrorCodes.PROVIDER_NOT_CONFIGURED,
        "Звонки не подключены: LiveKit-сервер не развёрнут (см. OPEN_QUESTIONS Q10). Настройте LIVEKIT_API_KEY/SECRET/URL.",
        503,
      );
    }
    // Формат claims LiveKit v1: iss=apiKey, sub=identity, video{room, roomJoin}, exp, nbf.
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss: keys.apiKey,
      sub: identity,
      nbf: now,
      exp: now + ttlSec,
      video: {
        roomJoin: true,
        room: roomName,
        canPublish: true,
        canSubscribe: true,
      },
    };
    const token = jwt.sign(payload, keys.apiSecret, { algorithm: "HS256" });
    return { token, roomName, serverUrl: keys.serverUrl };
  }
}
