import { Injectable, Logger } from '@nestjs/common';
import {
  AccountStatus,
  AuthIdentityStatus,
  AuthProvider,
  DocumentType,
  Prisma,
  User,
} from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import {
  AppError,
  ErrorCodes,
  badRequest,
  conflict,
  unauthorized,
} from '../../common/errors/app-error';
import { parseBirthDate, isAdult } from '../../common/utils/domain.util';
import { sha256Hex } from '../../common/utils/hash.util';
import { PrismaService } from '../../prisma/prisma.service';

/** Версии документов, принимаемых при регистрации (меняются вместе с публикацией документов). */
export const DOCUMENT_VERSIONS: Record<DocumentType, string> = {
  TERMS: '2026-12-06',
  PRIVACY_POLICY: '2026-12-06',
  PD_CONSENT: '2026-12-06',
  COMMUNITY_RULES: '2026-12-06',
};

export interface ConsentBundle {
  terms?: boolean;
  privacyPolicy?: boolean;
  pdConsent?: boolean;
  communityRules?: boolean;
}

/**
 * Аккаунтные операции: создание пользователя, принятие документов, проверка 18+,
 * объединение соц. идентичностей с подтверждённым телефоном (правило Q9:
 * существующий аккаунт с телефоном поглощает идентичность, а не создаёт дубль).
 */
@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Проверка даты рождения: строгий формат + 18+. */
  assertAdult(birthDate: string): Date {
    const parsed = parseBirthDate(birthDate);
    if (!parsed) {
      throw badRequest('Дата рождения должна быть в формате YYYY-MM-DD', ErrorCodes.VALIDATION);
    }
    if (!isAdult(parsed)) {
      throw badRequest('Регистрация доступна только с 18 лет', ErrorCodes.UNDERAGE);
    }
    return parsed;
  }

  /**
   * Создание аккаунта после подтверждения телефона.
   * Телефон уже проверен кодом; создаём пользователя с privacy/settings/notification/registration
   * дефолтами и фиксируем принятие документов.
   */
  async createVerifiedUser(params: {
    phoneE164: string;
    birthDate?: string | null;
    email?: string | null;
    emailVerified?: boolean;
    consents?: ConsentBundle;
  }): Promise<User> {
    const phoneNormalized = params.phoneE164;
    const phoneHash = sha256Hex(phoneNormalized.replace(/\D/g, ''));
    const birth = params.birthDate ? this.assertAdult(params.birthDate) : null;

    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ phoneNormalized }, { phoneHash }] },
      select: { id: true, status: true },
    });
    if (existing) {
      throw conflict('Этот номер уже зарегистрирован. Войдите в аккаунт.', ErrorCodes.ALREADY_REGISTERED);
    }

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          status: AccountStatus.PENDING_PROFILE,
          phoneNormalized,
          phoneHash,
          phoneVerifiedAt: new Date(),
          email: params.email ?? null,
          emailVerifiedAt: params.emailVerified ? new Date() : null,
          birthDate: birth,
          settings: { create: {} },
          privacySettings: { create: {} },
          notificationPrefs: { create: {} },
          registration: { create: { currentStep: birth ? 'PROFILE' : 'BIRTHDATE' } },
        },
      });
      await this.acceptDocuments(tx, user.id, params.consents);
      return user;
    });
  }

  async acceptDocuments(
    tx: Prisma.TransactionClient,
    userId: string,
    consents?: ConsentBundle,
  ): Promise<void> {
    const accepted: DocumentType[] = [];
    if (consents?.terms) accepted.push('TERMS');
    if (consents?.privacyPolicy) accepted.push('PRIVACY_POLICY');
    if (consents?.pdConsent) accepted.push('PD_CONSENT');
    if (consents?.communityRules) accepted.push('COMMUNITY_RULES');
    if (accepted.length === 0) return;
    for (const documentType of accepted) {
      await tx.documentAcceptance.upsert({
        where: {
          userId_documentType_documentVersion: {
            userId,
            documentType,
            documentVersion: DOCUMENT_VERSIONS[documentType],
          },
        },
        create: { userId, documentType, documentVersion: DOCUMENT_VERSIONS[documentType] },
        update: {},
      });
    }
  }

  /**
   * Найти пользователя по подтверждённому телефону.
   * До подтверждения номера кодом существование аккаунта наружу не раскрывается.
   */
  async findUserByVerifiedPhone(phoneE164: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { phoneNormalized: phoneE164 } });
  }

  /**
   * Объединение соц. идентичности с аккаунтом по телефону (Q9):
   * - аккаунт с номером уже есть → идентичность привязывается к нему;
   * - идентичность уже привязана к другому пользователю → отказ (не перетираем молча);
   * - идентичность висела в PENDING_PHONE_LINK → привязываем.
   */
  async linkIdentityToPhoneAccount(params: {
    provider: AuthProvider;
    providerUserId: string;
    email?: string | null;
    phoneE164: string;
  }): Promise<{ user: User; linkedNow: boolean }> {
    const user = await this.findUserByVerifiedPhone(params.phoneE164);
    if (!user) {
      throw badRequest('Телефон не подтверждён или аккаунт не найден', ErrorCodes.PHONE_REQUIRED);
    }
    const identity = await this.prisma.authIdentity.findUnique({
      where: { provider_providerUserId: { provider: params.provider, providerUserId: params.providerUserId } },
    });
    if (identity?.userId === user.id) {
      return { user, linkedNow: false };
    }
    if (identity?.userId && identity.userId !== user.id) {
      throw conflict(
        'Этот аккаунт провайдера уже привязан к другому пользователю. Обратитесь в поддержку.',
        ErrorCodes.CONFLICT,
      );
    }
    if (identity) {
      await this.prisma.authIdentity.update({
        where: { id: identity.id },
        data: { userId: user.id, status: AuthIdentityStatus.LINKED, linkedAt: new Date() },
      });
      await this.audit.log({
        actorType: 'USER',
        actorId: user.id,
        action: 'auth.identity_linked',
        targetType: 'auth_identity',
        targetId: identity.id,
        metadata: { provider: params.provider },
      });
    } else {
      await this.prisma.authIdentity.create({
        data: {
          userId: user.id,
          provider: params.provider,
          providerUserId: params.providerUserId,
          emailSnapshot: params.email ?? null,
          status: AuthIdentityStatus.LINKED,
          linkedAt: new Date(),
        },
      });
    }
    return { user, linkedNow: true };
  }

  /**
   * Сохранить «висящую» идентичность до подтверждения телефона:
   * userId = null, status = PENDING_PHONE_LINK. После подтверждения — link через linkIdentityToPhoneAccount.
   */
  async storePendingIdentity(params: {
    provider: AuthProvider;
    providerUserId: string;
    email?: string | null;
  }): Promise<string> {
    const identity = await this.prisma.authIdentity.upsert({
      where: { provider_providerUserId: { provider: params.provider, providerUserId: params.providerUserId } },
      create: {
        provider: params.provider,
        providerUserId: params.providerUserId,
        emailSnapshot: params.email ?? null,
        status: AuthIdentityStatus.PENDING_PHONE_LINK,
      },
      update: { emailSnapshot: params.email ?? null },
    });
    return identity.id;
  }

  /** Проверка, что аккаунт не в запрещённом статусе. */
  assertUsable(user: Pick<User, 'status'>): void {
    if (user.status === AccountStatus.BLOCKED) {
      throw unauthorized('Аккаунт заблокирован', ErrorCodes.ACCOUNT_BLOCKED);
    }
    if (user.status === AccountStatus.DELETED) {
      throw unauthorized('Аккаунт удалён', ErrorCodes.ACCOUNT_BLOCKED);
    }
    if (user.status === AccountStatus.PENDING_DELETION) {
      throw unauthorized(
        'Аккаунт в процессе удаления. Восстановить: POST /account/deletion-request/recover',
        ErrorCodes.ACCOUNT_PENDING_DELETION,
      );
    }
  }

  /** Обновление даты рождения допускается ровно один раз, пока она не задана. */
  async setBirthDateIfUnset(userId: string, birthDate: string): Promise<User> {
    const parsed = this.assertAdult(birthDate);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.birthDate) {
      throw new AppError(ErrorCodes.BIRTHDATE_IMMUTABLE, 'Дата рождения уже указана и не может быть изменена самостоятельно', 409);
    }
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { birthDate: parsed },
    });
    await this.prisma.registrationProgress.updateMany({
      where: { userId },
      data: { currentStep: 'PROFILE' },
    });
    await this.audit.log({ actorType: 'USER', actorId: userId, action: 'user.birthdate_set' });
    return updated;
  }
}
