import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AccountStatus, User } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ErrorCodes, unauthorized } from '../../common/errors/app-error';
import { randomToken, sha256Hex } from '../../common/utils/hash.util';
import { PrismaService } from '../../prisma/prisma.service';

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number;
  refreshTokenExpiresAt: Date;
}

/** Контекст клиента для сессии: deviceId/ipUserAgent не логируем в открытом виде. */
export interface SessionContext {
  deviceId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * Сервис «своего» JWT (access) и opaque refresh-сессий.
 * В БД хранится только sha256(refresh), с ротацией и детекцией повторного
 * использования старого токена (reuse detection → отзыв всей цепочки).
 */
@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);
  private readonly accessTtl: string;
  private readonly refreshTtlDays: number;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {
    this.accessTtl = process.env.JWT_ACCESS_TTL ?? '15m';
    this.refreshTtlDays = Number(process.env.JWT_REFRESH_TTL_DAYS ?? 30);
  }

  private accessSecret(): string {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) throw new Error('JWT_ACCESS_SECRET is not configured');
    return secret;
  }

  private refreshSecret(): string {
    const secret = process.env.JWT_REFRESH_SECRET;
    if (!secret) throw new Error('JWT_REFRESH_SECRET is not configured');
    return secret;
  }

  async issueSession(user: Pick<User, 'id' | 'status' | 'phoneVerifiedAt' | 'emailVerifiedAt'>, ctx: SessionContext = {}): Promise<SessionTokens> {
    const refreshToken = this.signRefreshToken();
    const refreshTokenHash = this.hashToken(refreshToken);
    const expiresAt = new Date(Date.now() + this.refreshTtlDays * 24 * 3600 * 1000);

    const session = await this.prisma.userSession.create({
      data: {
        userId: user.id,
        deviceId: ctx.deviceId ?? null,
        refreshTokenHash,
        expiresAt,
        ipHash: ctx.ip ? sha256Hex(ctx.ip) : null,
        userAgent: ctx.userAgent ? ctx.userAgent.slice(0, 255) : null,
      },
    });

    const { token: accessToken, expiresIn } = await this.signAccessToken(user, session.id);
    return { accessToken, refreshToken, accessTokenExpiresIn: expiresIn, refreshTokenExpiresAt: expiresAt };
  }

  private async signAccessToken(
    user: Pick<User, 'id' | 'status' | 'phoneVerifiedAt' | 'emailVerifiedAt'>,
    sessionId: string,
  ): Promise<{ token: string; expiresIn: number }> {
    const payload = {
      sub: user.id,
      sid: sessionId,
      st: user.status,
      pv: Boolean(user.phoneVerifiedAt),
      ev: Boolean(user.emailVerifiedAt),
    };
    const token = await this.jwt.signAsync(payload, {
      secret: this.accessSecret(),
      expiresIn: this.accessTtl,
    });
    const decoded = this.jwt.decode(token) as { exp?: number } | null;
    const expiresIn = decoded?.exp ? Math.max(1, decoded.exp - Math.floor(Date.now() / 1000)) : 0;
    return { token, expiresIn };
  }

  private signRefreshToken(): string {
    // Opaque refresh: случайные байты, не JWT — сервер проверяет хеш в БД.
    return randomToken(48);
  }

  private hashToken(token: string): string {
    return sha256Hex(`${token}:${this.refreshSecret()}`);
  }

  /** Верификация access-токена. Возвращает payload или null (без исключений). */
  async verifyAccessToken(token: string): Promise<{ userId: string; sessionId: string; phoneVerified: boolean; status: AccountStatus } | null> {
    try {
      const payload = await this.jwt.verifyAsync(token, { secret: this.accessSecret() });
      if (!payload || typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
      const session = await this.prisma.userSession.findUnique({
        where: { id: payload.sid },
        select: { userId: true, revokedAt: true, expiresAt: true },
      });
      // Отозванная сессия немедленно (до истечения access) инвалидирует свои access-токены.
      if (!session || session.userId !== payload.sub || session.revokedAt || session.expiresAt < new Date()) {
        return null;
      }
      return {
        userId: payload.sub,
        sessionId: payload.sid,
        phoneVerified: Boolean(payload.pv),
        status: (payload.st as AccountStatus) ?? AccountStatus.PENDING_PHONE,
      };
    } catch {
      return null;
    }
  }

  /**
   * Ротация refresh-токена. Реакции:
   * - валидный текущий токен → новая сессия, старая помечается revoked и связана rotatedTo;
   * - повторное использование уже ротированного токена → отзыв всей цепочки сессий пользователя.
   */
  async rotateRefreshToken(refreshToken: string, ctx: SessionContext = {}): Promise<{ tokens: SessionTokens; userId: string; phoneVerified: boolean }> {
    const refreshTokenHash = this.hashToken(refreshToken);
    const session = await this.prisma.userSession.findUnique({
      where: { refreshTokenHash },
      include: { user: true },
    });
    if (!session) {
      throw unauthorized('Недействительный refresh-токен', ErrorCodes.TOKEN_INVALID);
    }
    if (session.revokedAt) {
      // reuse после отзыва: возможная кража. Отзываем все активные сессии пользователя.
      await this.prisma.userSession.updateMany({
        where: { userId: session.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.log({
        actorType: 'USER',
        actorId: session.userId,
        action: 'auth.refresh_reuse_detected',
        targetType: 'user_session',
        targetId: session.id,
      });
      this.logger.warn(`Refresh reuse detected for user ${session.userId}: все сессии отозваны`);
      throw unauthorized('Refresh-токен уже был использован', ErrorCodes.TOKEN_REUSED);
    }
    if (session.expiresAt < new Date()) {
      throw unauthorized('Срок действия refresh-токена истёк', ErrorCodes.TOKEN_EXPIRED);
    }
    if (
      session.user.status === AccountStatus.BLOCKED ||
      session.user.status === AccountStatus.DELETED ||
      session.user.status === AccountStatus.PENDING_DELETION
    ) {
      throw unauthorized('Аккаунт недоступен', ErrorCodes.ACCOUNT_BLOCKED);
    }

    const newRefresh = this.signRefreshToken();
    const newHash = this.hashToken(newRefresh);
    const expiresAt = new Date(Date.now() + this.refreshTtlDays * 24 * 3600 * 1000);
    const newSession = await this.prisma.$transaction(async (tx) => {
      await tx.userSession.update({
        where: { id: session.id },
        data: { revokedAt: new Date() },
      });
      return tx.userSession.create({
        data: {
          userId: session.userId,
          deviceId: session.deviceId,
          refreshTokenHash: newHash,
          rotatedFromId: session.id,
          expiresAt,
          ipHash: ctx.ip ? sha256Hex(ctx.ip) : null,
          userAgent: (ctx.userAgent ?? session.userAgent)?.slice(0, 255) ?? null,
        },
      });
    });

    const { token: accessToken, expiresIn } = await this.signAccessToken(session.user, newSession.id);
    return {
      tokens: { accessToken, refreshToken: newRefresh, accessTokenExpiresIn: expiresIn, refreshTokenExpiresAt: expiresAt },
      userId: session.userId,
      phoneVerified: Boolean(session.user.phoneVerifiedAt),
    };
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllSessions(userId: string): Promise<number> {
    const res = await this.prisma.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return res.count;
  }

  /** Публичный хелпер: хеш произвольного значения тем же способом (для кодов/номеров). */
  hashValue(value: string): string {
    return sha256Hex(value);
  }

  /** Генерация numeric-кода через crypto.randomInt. */
  generateCode(length = 6): string {
    let out = '';
    for (let i = 0; i < length; i += 1) out += String(randomInt(0, 10));
    return out;
  }
}
