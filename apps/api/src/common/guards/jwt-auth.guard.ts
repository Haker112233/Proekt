import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccountStatus } from '@prisma/client';
import type { Request } from 'express';
import { forbidden, unauthorized } from '../errors/app-error';
import { IS_PUBLIC_KEY, PHONE_VERIFIED_KEY } from '../decorators/auth.decorators';
import type { AuthUser } from '../decorators/current-user.decorator';
import { TokenService } from '../../modules/auth/token.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = request.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw unauthorized('Требуется авторизация', 'UNAUTHORIZED');
    }

    const payload = await this.tokens.verifyAccessToken(token);
    if (!payload) {
      throw unauthorized('Токен недействителен или истёк', 'TOKEN_INVALID');
    }
    if (payload.status === AccountStatus.BLOCKED || payload.status === AccountStatus.DELETED) {
      throw forbidden('Аккаунт заблокирован или удалён', 'ACCOUNT_BLOCKED');
    }

    const user: AuthUser = {
      userId: payload.userId,
      sessionId: payload.sessionId,
      phoneVerified: payload.phoneVerified,
      role: null,
    };
    request.user = user;

    const needsPhone = this.reflector.getAllAndOverride<boolean>(PHONE_VERIFIED_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (needsPhone && !user.phoneVerified) {
      throw forbidden('Подтвердите номер телефона, чтобы продолжить', 'PHONE_NOT_VERIFIED');
    }
    return true;
  }
}
