import { Injectable } from '@nestjs/common';
import { AuthProvider } from '@prisma/client';
import { SocialVerifier, VerifiedIdentity } from './social-verifier.interface';

/**
 * dev-only проверка соц. входа без реальных ключей провайдеров.
 * Требует ЯВНОГО AUTH_DEV_MOCKS=true; иначе используется NotConfiguredSocialVerifier.
 * Mock принимает idToken вида "dev:<provider>:<subject>[:email]" — только для локальных тестов.
 */
@Injectable()
export class MockSocialVerifier implements SocialVerifier {
  readonly kind = 'dev-mock';

  async verify(provider: string, payload: { idToken?: string }): Promise<VerifiedIdentity> {
    const token = payload.idToken ?? '';
    const parts = token.split(':');
    if (parts[0] !== 'dev' || parts[1] !== provider.toLowerCase() || !parts[2]) {
      throw new Error('Invalid dev mock token');
    }
    return {
      provider: provider.toUpperCase() as VerifiedIdentity['provider'],
      providerUserId: parts[2],
      email: parts[3] ?? null,
    };
  }
}

@Injectable()
export class NotConfiguredSocialVerifier implements SocialVerifier {
  readonly kind = 'not-configured';

  async verify(): Promise<VerifiedIdentity> {
    throw new Error(
      'Соц. вход не настроен: ключи провайдеров не подключены (Q10). Разрешён только явный dev-mock (AUTH_DEV_MOCKS=true).',
    );
  }
}

export const SOCIAL_VERIFIER = 'SOCIAL_VERIFIER';

export function socialVerifierFactory(
  mock: MockSocialVerifier,
  notConfigured: NotConfiguredSocialVerifier,
): SocialVerifier {
  const enabled = (process.env.AUTH_DEV_MOCKS ?? 'false') === 'true' && process.env.NODE_ENV !== 'production';
  return enabled ? mock : notConfigured;
}

export type { AuthProvider };
