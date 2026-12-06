import { Injectable, Logger } from '@nestjs/common';
import { SmsSender } from './sms-sender.interface';

/**
 * dev-only SMS-адаптер: «отправка» = запись в лог процесса.
 * Включается только при SMS_PROVIDER=dev-log; в production env-валидация его запрещает.
 * Полный телефон в лог не пишется — только маскированный вид.
 */
@Injectable()
export class DevLogSmsSender implements SmsSender {
  readonly kind = 'dev-log';
  readonly isDevOnly = true;
  private readonly logger = new Logger('Sms(dev-only)');

  async send(phoneE164: string, text: string): Promise<{ providerRequestId: string | null }> {
    this.logger.warn(`[DEV ONLY] SMS не отправлена реально. Маскированный номер: ${maskPhone(phoneE164)}; текст: ${text}`);
    return { providerRequestId: null };
  }
}

export function maskPhone(phoneE164: string): string {
  const digits = phoneE164.replace(/\D/g, '');
  if (digits.length < 6) return '***';
  return `+${digits.slice(0, 1)}***${digits.slice(-4)}`;
}
