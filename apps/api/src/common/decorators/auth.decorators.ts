import { SetMetadata } from '@nestjs/common';

/** Публичный маршрут — глобальный JwtAuthGuard его пропускает. */
export const IS_PUBLIC_KEY = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/**
 * Маршрут доступен только при подтверждённом телефоне
 * (телефон обязателен при любом способе регистрации).
 */
export const PHONE_VERIFIED_KEY = 'requiresPhoneVerified';
export const RequiresPhoneVerified = () => SetMetadata(PHONE_VERIFIED_KEY, true);
