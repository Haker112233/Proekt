import { AuthProvider } from '@prisma/client';

export interface VerifiedIdentity {
  provider: Exclude<AuthProvider, 'EMAIL' | 'PHONE'>;
  providerUserId: string;
  email?: string | null;
}

/**
 * Проверка токена/кода соц. провайдера на сервере (Apple/Google/VK).
 * В dev допускается детерминированный mock ТОЛЬКО при явном AUTH_DEV_MOCKS=true;
 * при отсутствии ключей провайдера и выключенных моках возвращается PROVIDER_NOT_CONFIGURED,
 * а не поддельный успех.
 */
export interface SocialVerifier {
  readonly kind: string;
  verify(provider: string, payload: { idToken?: string; accessToken?: string; code?: string }): Promise<VerifiedIdentity>;
}
