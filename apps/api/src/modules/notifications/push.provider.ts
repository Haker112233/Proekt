import { Injectable, Logger } from "@nestjs/common";

export interface PushMessage {
  /** Безопасные данные: id и тип. ТЕКСТА сообщений здесь быть не может. */
  data: Record<string, string>;
  /** Провайдерный приоритет: security-уведомления идут с высоким. */
  highPriority: boolean;
}

export interface PushDeliveryResult {
  provider: string;
  accepted: number;
  rejected: number;
  simulated: boolean;
}

/**
 * Push-провайдер (абстракция).
 * Реальные APNs/FCM не подключены (нет ключей, Q10) — dev-драйвер только логирует
 * факт доставки и в тестовом режиме складывает payload в память для проверок.
 * Никакой имитации «успешной отправки в APNs» в production-режиме нет.
 */
@Injectable()
export class PushProvider {
  private readonly logger = new Logger(PushProvider.name);
  /** Последние «отправленные» payload'ы — только когда PUSH_DEV_CAPTURE=true (тесты). */
  readonly captured: Array<{
    token: string;
    platform: string;
    message: PushMessage;
  }> = [];

  get mode(): "dev-log" | "not-configured" {
    return process.env.PUSH_DEV_MODE === "true" ? "dev-log" : "not-configured";
  }

  async send(
    tokens: Array<{ token: string; platform: string }>,
    message: PushMessage,
  ): Promise<PushDeliveryResult> {
    if (this.mode === "not-configured") {
      // Честно: push-канал недоступен без ключей APNs/FCM.
      this.logger.warn(
        "Push не отправлен: APNs/FCM не настроены (PUSH_DEV_MODE != true).",
      );
      return {
        provider: "none",
        accepted: 0,
        rejected: tokens.length,
        simulated: false,
      };
    }
    for (const t of tokens) {
      if (process.env.PUSH_DEV_CAPTURE === "true")
        this.captured.push({ ...t, message });
    }
    this.logger.log(
      `[dev-log] push на ${tokens.length} устройств(о), data=${JSON.stringify(message.data)}`,
    );
    return {
      provider: "dev-log",
      accepted: tokens.length,
      rejected: 0,
      simulated: true,
    };
  }
}
