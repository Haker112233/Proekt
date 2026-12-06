import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { PhoneVerificationPurpose } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { AppError, ErrorCodes, badRequest, conflict } from '../../common/errors/app-error';
import { canonicalPhone, toE164 } from '../../common/utils/domain.util';
import { sha256Hex } from '../../common/utils/hash.util';
import { PrismaService } from '../../prisma/prisma.service';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { SmsSender } from './sms/sms-sender.interface';

export const PHONE_CODE_TTL_MIN = 10;
export const PHONE_CODE_MAX_ATTEMPTS = 5;
/** Не более 3 SMS на номер за 15 минут и не чаще, чем раз в 60 секунд. */
export const PHONE_SEND_LIMIT = 3;
export const PHONE_SEND_WINDOW_SEC = 15 * 60;
export const PHONE_RESEND_COOLDOWN_SEC = 60;

/**
 * Отправка и проверка SMS-кодов. Код хранится только как SHA-256 хеш,
 * число попыток ограничено, повторная отправка — с кулдауном.
 * Возврат кода в ответе API возможен ТОЛЬКО в dev-адаптере и только при DEV_EXPOSE_SMS_CODE=true.
 */
@Injectable()
export class PhoneVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rateLimit: RateLimitService,
    @Inject('SMS_SENDER') private readonly sms: SmsSender,
  ) {}

  async requestCode(
    rawPhone: string,
    purpose: PhoneVerificationPurpose,
  ): Promise<{ phoneE164: string; expiresInSec: number; devCode?: string }> {
    const phoneE164 = toE164(rawPhone);
    if (!phoneE164) {
      throw badRequest('Некорректный номер телефона: укажите номер в международном формате', ErrorCodes.PHONE_INVALID);
    }
    const phoneHash = sha256Hex(canonicalPhone(phoneE164));

    const sendLimit = await this.rateLimit.hit(`sms:send:${phoneHash}:15m`, PHONE_SEND_LIMIT, PHONE_SEND_WINDOW_SEC);
    if (!sendLimit.allowed) {
      throw new AppError(
        ErrorCodes.RATE_LIMITED,
        `Слишком много запросов кода. Повторите через ${sendLimit.retryAfterSec} с.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const cooldown = await this.rateLimit.hit(`sms:cooldown:${phoneHash}`, 1, PHONE_RESEND_COOLDOWN_SEC);
    if (!cooldown.allowed) {
      throw conflict(`Код уже отправлен. Повторная отправка через ${cooldown.retryAfterSec} с.`, ErrorCodes.RATE_LIMITED);
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const codeHash = sha256Hex(`${phoneE164}:${code}`);
    await this.prisma.phoneVerification.create({
      data: {
        phoneHash,
        codeHash,
        purpose,
        expiresAt: new Date(Date.now() + PHONE_CODE_TTL_MIN * 60 * 1000),
      },
    });

    const sent = await this.sms.send(phoneE164, `LoveFace: код подтверждения ${code}. Никому не сообщайте его.`);
    const devExpose = this.sms.isDevOnly && (process.env.DEV_EXPOSE_SMS_CODE ?? 'false') === 'true';
    return {
      phoneE164,
      expiresInSec: PHONE_CODE_TTL_MIN * 60,
      ...(devExpose ? { devCode: code } : {}),
    };
  }

  /**
   * Проверка кода. Успешная проверка помечает ВСЕ активные коды этого номера потреблёнными
   * (защита от параллельного переиспользования), неверная — увеличивает attempts.
   */
  async verifyCode(rawPhone: string, purpose: PhoneVerificationPurpose, code: string): Promise<string> {
    const phoneE164 = toE164(rawPhone);
    if (!phoneE164) {
      throw badRequest('Некорректный номер телефона', ErrorCodes.PHONE_INVALID);
    }
    const phoneHash = sha256Hex(canonicalPhone(phoneE164));

    const verifyLimit = await this.rateLimit.hit(`sms:verify:${phoneHash}`, 10, 15 * 60);
    if (!verifyLimit.allowed) {
      throw conflict('Слишком много попыток. Повторите позже.', ErrorCodes.RATE_LIMITED);
    }

    const record = await this.prisma.phoneVerification.findFirst({
      where: { phoneHash, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!record) {
      throw badRequest('Код не найден или истёк. Запросите новый.', ErrorCodes.CODE_EXPIRED);
    }
    if (record.attempts >= PHONE_CODE_MAX_ATTEMPTS) {
      throw conflict('Превышено число попыток. Запросите новый код.', ErrorCodes.CODE_INVALID);
    }

    const expected = sha256Hex(`${phoneE164}:${code}`);
    if (expected !== record.codeHash) {
      await this.prisma.phoneVerification.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
      throw badRequest('Неверный код подтверждения', ErrorCodes.CODE_INVALID);
    }

    await this.prisma.phoneVerification.updateMany({
      where: { phoneHash, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    return phoneE164;
  }

  /** Проверен ли номер недавно (для сценария «телефон уже занят» — не палим существование до кода). */
  async hasPendingCode(rawPhone: string, purpose: PhoneVerificationPurpose): Promise<boolean> {
    const phoneE164 = toE164(rawPhone);
    if (!phoneE164) return false;
    const phoneHash = sha256Hex(canonicalPhone(phoneE164));
    const rec = await this.prisma.phoneVerification.findFirst({
      where: { phoneHash, purpose, consumedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    return Boolean(rec);
  }
}
