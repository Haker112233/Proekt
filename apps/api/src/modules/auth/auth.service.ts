import { Inject, Injectable, Logger } from '@nestjs/common';
import { AccountStatus, AuthIdentityStatus, AuthProvider, PhoneVerificationPurpose, User } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { ErrorCodes, badRequest, conflict, notFound, unauthorized } from '../../common/errors/app-error';
import { normalizeEmail, toE164 } from '../../common/utils/domain.util';
import { sha256Hex } from '../../common/utils/hash.util';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountService, ConsentBundle } from './account.service';
import { PasswordService } from './password.service';
import { PhoneVerificationService } from './phone-verification.service';
import { SessionContext, SessionTokens, TokenService } from './token.service';
import { SOCIAL_VERIFIER } from './oauth/mock.social-verifier';
import type { SocialVerifier } from './oauth/social-verifier.interface';

export interface AuthResult {
  user: PublicUser;
  tokens: SessionTokens;
  nextStep: 'BIRTHDATE' | 'PROFILE' | 'DONE';
}

export interface PublicUser {
  id: string;
  status: AccountStatus;
  phoneVerified: boolean;
  emailVerified: boolean;
  email: string | null;
  birthDate: string | null;
  registrationStep: string | null;
}

/** Максимум попыток входа по e-mail/паролю для одного e-mail за 15 минут. */
const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_SEC = 15 * 60;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: AccountService,
    private readonly phoneCodes: PhoneVerificationService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
    @Inject(SOCIAL_VERIFIER) private readonly social: SocialVerifier,
  ) {}

  // ─────────────────────────── Регистрация ───────────────────────────

  /**
   * Регистрация e-mail + пароль + телефон. Телефон подтверждается кодом
   * (обязателен при ЛЮБОМ способе регистрации — правило ТЗ).
   */
  async registerEmail(input: {
    email: string;
    password: string;
    phone: string;
    phoneCode: string;
    birthDate: string;
    consents?: ConsentBundle;
    ctx?: SessionContext;
  }): Promise<AuthResult> {
    if (!this.passwords.validatePolicy(input.password)) {
      throw badRequest('Пароль должен содержать от 8 до 128 символов', ErrorCodes.VALIDATION);
    }
    const email = normalizeEmail(input.email);
    const phoneE164 = await this.phoneCodes.verifyCode(input.phone, PhoneVerificationPurpose.REGISTRATION, input.phoneCode);

    const user = await this.accounts.createVerifiedUser({
      phoneE164,
      birthDate: input.birthDate,
      email,
      emailVerified: false,
      consents: input.consents,
    });
    const passwordHash = await this.passwords.hash(input.password);
    await this.prisma.authIdentity.create({
      data: { userId: user.id, provider: AuthProvider.EMAIL, providerUserId: email, passwordHash, status: AuthIdentityStatus.LINKED, linkedAt: new Date() },
    });
    await this.audit.log({ actorType: 'USER', actorId: user.id, action: 'auth.register_email' });
    return this.result(user, input.ctx);
  }

  /** Вход по e-mail и паролю; одинаковый ответ на неверный e-mail и пароль (anti-enumeration). */
  async loginEmail(input: { email: string; password: string; ctx?: SessionContext }): Promise<AuthResult> {
    const email = normalizeEmail(input.email);
    const rl = await this.rateLimit.hit(`login:email:${sha256Hex(email)}`, LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_SEC);
    if (!rl.allowed) {
      throw conflict(`Слишком много попыток входа. Повторите через ${rl.retryAfterSec} с.`, ErrorCodes.RATE_LIMITED);
    }
    const identity = await this.prisma.authIdentity.findUnique({
      where: { provider_providerUserId: { provider: AuthProvider.EMAIL, providerUserId: email } },
      include: { user: true },
    });
    const ok = identity?.passwordHash ? await this.passwords.verify(input.password, identity.passwordHash) : false;
    if (!ok || !identity?.user) {
      await this.audit.log({ actorType: 'SYSTEM', action: 'auth.login_email_failed' });
      throw unauthorized('Неверный e-mail или пароль', ErrorCodes.INVALID_CREDENTIALS);
    }
    const user = identity.user;
    this.assertNotBlocked(user);
    // E-mail-вход возможен только после подтверждения телефона (наша регистрация это гарантирует).
    if (!user.phoneVerifiedAt) {
      throw unauthorized('Сначала подтвердите номер телефона', ErrorCodes.PHONE_NOT_VERIFIED);
    }
    await this.rateLimit.reset(`login:email:${sha256Hex(email)}`);
    await this.audit.log({ actorType: 'USER', actorId: user.id, action: 'auth.login_email' });
    return this.result(user, input.ctx);
  }

  /** Вход по телефону + SMS-код (в т.ч. для аккаунтов без пароля). */
  async loginPhone(input: { phone: string; code: string; ctx?: SessionContext }): Promise<AuthResult> {
    const phoneE164 = await this.phoneCodes.verifyCode(input.phone, PhoneVerificationPurpose.LOGIN, input.code);
    const user = await this.accounts.findUserByVerifiedPhone(phoneE164);
    if (!user) {
      // Не раскрываем, зарегистрирован ли номер: корректный код без аккаунта = «продолжите регистрацию».
      throw notFound('Аккаунт с этим номером не найден. Завершите регистрацию.');
    }
    this.assertNotBlocked(user);
    await this.audit.log({ actorType: 'USER', actorId: user.id, action: 'auth.login_phone' });
    return this.result(user, input.ctx);
  }

  /**
   * Соц. вход (Apple/Google/VK). Идентичность проверяется на сервере.
   * Если номера нет — создаётся «висящая» идентичность и в ответе nextStep=PHONE_REQUIRED,
   * БЕЗ выпуска токенов (по ТЗ соц. вход связывается только после подтверждения телефона).
   */
  async socialStart(input: {
    provider: string;
    idToken: string;
    phone?: string;
    phoneCode?: string;
    birthDate?: string;
    consents?: ConsentBundle;
    ctx?: SessionContext;
  }): Promise<AuthResult | { pendingIdentity: true; nextStep: 'PHONE_REQUIRED' }> {
    const providerUpper = input.provider.toUpperCase();
    if (!['APPLE', 'GOOGLE', 'VK'].includes(providerUpper)) {
      throw badRequest('Неподдерживаемый провайдер', ErrorCodes.VALIDATION);
    }
    let verified;
    try {
      verified = await this.social.verify(input.provider, { idToken: input.idToken });
    } catch (error) {
      throw badRequest(
        `Не удалось проверить токен ${providerUpper}: ${(error as Error).message}. В dev-среде разрешён mock при AUTH_DEV_MOCKS=true.`,
        ErrorCodes.PROVIDER_NOT_CONFIGURED,
      );
    }
    const provider = providerUpper as AuthProvider;

    // 1) Идентичность уже привязана → обычный вход.
    const existing = await this.prisma.authIdentity.findUnique({
      where: { provider_providerUserId: { provider, providerUserId: verified.providerUserId } },
      include: { user: true },
    });
    if (existing?.userId && existing.user) {
      this.assertNotBlocked(existing.user);
      await this.audit.log({ actorType: 'USER', actorId: existing.user.id, action: 'auth.login_social', metadata: { provider } });
      return this.result(existing.user, input.ctx);
    }

    // 2) Есть телефон и код → подтверждение, затем привязка/поглощение аккаунта (Q9).
    if (input.phone && input.phoneCode) {
      const phoneE164 = await this.phoneCodes.verifyCode(input.phone, PhoneVerificationPurpose.PHONE_LINKING, input.phoneCode);
      const existingUser = await this.accounts.findUserByVerifiedPhone(phoneE164);
      if (existingUser) {
        const { user } = await this.accounts.linkIdentityToPhoneAccount({
          provider,
          providerUserId: verified.providerUserId,
          email: verified.email,
          phoneE164,
        });
        this.assertNotBlocked(user);
        await this.audit.log({ actorType: 'USER', actorId: user.id, action: 'auth.social_linked_existing', metadata: { provider } });
        return this.result(user, input.ctx);
      }
      // Новый аккаунт: телефон подтверждён, создаём пользователя и сразу привязываем идентичность.
      const user = await this.accounts.createVerifiedUser({
        phoneE164,
        birthDate: input.birthDate ?? null,
        email: verified.email ?? null,
        emailVerified: false,
        consents: input.consents,
      });
      await this.prisma.authIdentity.create({
        data: {
          userId: user.id,
          provider,
          providerUserId: verified.providerUserId,
          emailSnapshot: verified.email ?? null,
          status: AuthIdentityStatus.LINKED,
          linkedAt: new Date(),
        },
      });
      await this.audit.log({ actorType: 'USER', actorId: user.id, action: 'auth.register_social', metadata: { provider } });
      return this.result(user, input.ctx);
    }

    // 3) Телефона нет → сохраняем идентичность и просим телефон (токенов не выдаём).
    await this.accounts.storePendingIdentity({
      provider,
      providerUserId: verified.providerUserId,
      email: verified.email,
    });
    return { pendingIdentity: true, nextStep: 'PHONE_REQUIRED' };
  }

  /** Завершение соц. регистрации после запроса кода на PHONE_LINKING. */
  async socialComplete(input: {
    provider: string;
    idToken: string;
    phone: string;
    phoneCode: string;
    birthDate?: string;
    consents?: ConsentBundle;
    ctx?: SessionContext;
  }): Promise<AuthResult> {
    const res = await this.socialStart(input);
    if ('pendingIdentity' in res) {
      throw badRequest('Неожиданный результат соц. входа', ErrorCodes.VALIDATION);
    }
    return res;
  }

  // ─────────────────────────── Сессии ───────────────────────────

  async refresh(refreshToken: string, ctx?: SessionContext): Promise<{ tokens: SessionTokens; user: PublicUser }> {
    const rotated = await this.tokens.rotateRefreshToken(refreshToken, ctx);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: rotated.userId } });
    return { tokens: rotated.tokens, user: await this.publicUser(user) };
  }

  async logout(sessionId: string, userId: string): Promise<void> {
    await this.tokens.revokeSession(sessionId);
    await this.audit.log({ actorType: 'USER', actorId: userId, action: 'auth.logout', targetType: 'user_session', targetId: sessionId });
  }

  async logoutAll(userId: string): Promise<{ revoked: number }> {
    const revoked = await this.tokens.revokeAllSessions(userId);
    await this.audit.log({ actorType: 'USER', actorId: userId, action: 'auth.logout_all', metadata: { revoked } });
    return { revoked };
  }

  // ─────────────────────────── Прочее ───────────────────────────

  async me(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw notFound('Пользователь');
    return this.publicUser(user);
  }

  /** Задание даты рождения один раз (после соц. входа без даты). */
  async completeBirthdate(userId: string, birthDate: string): Promise<PublicUser> {
    const updated = await this.accounts.setBirthDateIfUnset(userId, birthDate);
    return this.publicUser(updated);
  }

  private assertNotBlocked(user: Pick<User, 'status'>): void {
    if (user.status === AccountStatus.BLOCKED) {
      throw unauthorized('Аккаунт заблокирован', ErrorCodes.ACCOUNT_BLOCKED);
    }
    if (user.status === AccountStatus.DELETED) {
      throw unauthorized('Аккаунт удалён', ErrorCodes.ACCOUNT_BLOCKED);
    }
    // Запрошено удаление: доступ закрыт немедленно; восстановление — публичными маршрутами.
    if (user.status === AccountStatus.PENDING_DELETION) {
      throw unauthorized(
        'Аккаунт в процессе удаления. Восстановить: POST /account/deletion-request/recover',
        ErrorCodes.ACCOUNT_PENDING_DELETION,
      );
    }
  }

  private async result(user: User, ctx?: SessionContext): Promise<AuthResult> {
    const tokens = await this.tokens.issueSession(user, ctx ?? {});
    const pub = await this.publicUser(user);
    return { user: pub, tokens, nextStep: this.nextStep(pub) };
  }

  private nextStep(pub: PublicUser): 'BIRTHDATE' | 'PROFILE' | 'DONE' {
    if (!pub.birthDate) return 'BIRTHDATE';
    if (pub.status === AccountStatus.ACTIVE) return 'DONE';
    return 'PROFILE';
  }

  private async publicUser(user: User): Promise<PublicUser> {
    const registration = await this.prisma.registrationProgress.findUnique({ where: { userId: user.id } });
    return {
      id: user.id,
      status: user.status,
      phoneVerified: Boolean(user.phoneVerifiedAt),
      emailVerified: Boolean(user.emailVerifiedAt),
      email: user.email,
      birthDate: user.birthDate ? user.birthDate.toISOString().slice(0, 10) : null,
      registrationStep: registration?.currentStep ?? null,
    };
  }
}
