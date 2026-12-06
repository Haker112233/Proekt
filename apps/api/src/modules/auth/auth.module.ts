import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuditService } from '../../common/audit/audit.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AccountService } from './account.service';
import { PasswordService } from './password.service';
import { PhoneVerificationService } from './phone-verification.service';
import { SmsModule } from './sms/sms.module';
import { TokenService } from './token.service';
import {
  MockSocialVerifier,
  NotConfiguredSocialVerifier,
  SOCIAL_VERIFIER,
  socialVerifierFactory,
} from './oauth/mock.social-verifier';

/**
 * AuthModule (Этап 3): регистрация e-mail/телефон/соц., SMS-коды, сессии с
 * ротацией refresh, 18+, принятие документов, глобальный JwtAuthGuard.
 */
@Module({
  imports: [JwtModule.register({}), SmsModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AccountService,
    PasswordService,
    PhoneVerificationService,
    TokenService,
    AuditService,
    RateLimitService,
    MockSocialVerifier,
    NotConfiguredSocialVerifier,
    {
      provide: SOCIAL_VERIFIER,
      useFactory: socialVerifierFactory,
      inject: [MockSocialVerifier, NotConfiguredSocialVerifier],
    },
    // Все эндпоинты закрыты по умолчанию; @Public() открывает конкретные маршруты.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
  exports: [TokenService, AccountService, AuditService, RateLimitService],
})
export class AuthModule {}
