import { Body, Controller, Get, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { PhoneVerificationPurpose } from "@prisma/client";
import type { Request } from "express";
import {
  CurrentUser,
  AuthUser,
} from "../../common/decorators/current-user.decorator";
import { Public } from "../../common/decorators/auth.decorators";
import { clientIp, userAgent } from "../../common/utils/request.util";
import { DOCUMENT_VERSIONS } from "./account.service";
import { AuthService } from "./auth.service";
import {
  LoginEmailDto,
  LoginPhoneDto,
  RefreshDto,
  RegisterEmailDto,
  SocialLoginDto,
} from "./dto/auth.dto";
import { RequestPhoneCodeDto, VerifyPhoneCodeDto } from "./dto/phone.dto";
import { PhoneVerificationService } from "./phone-verification.service";
import { SessionContext } from "./token.service";
import { IsString } from "class-validator";
import { RateLimit } from "../../common/rate-limit/rate-limit.guard";

class CompleteBirthdateDto {
  @IsString()
  birthDate!: string;
}

function ctxOf(req: Request): SessionContext {
  return {
    ip: clientIp(req),
    userAgent: userAgent(req),
    deviceId: null,
  };
}

@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly phoneCodes: PhoneVerificationService,
  ) {}

  @Public()
  @Get("documents")
  @ApiOperation({ summary: "Версии документов, принимаемых при регистрации" })
  documents() {
    return { versions: DOCUMENT_VERSIONS };
  }

  @Public()
  @Post("phone/request-code")
  @ApiOperation({ summary: "Отправить SMS-код на номер (register/link/login)" })
  async requestPhoneCode(@Body() dto: RequestPhoneCodeDto) {
    const purpose = (dto.purpose ?? "REGISTRATION") as PhoneVerificationPurpose;
    return this.phoneCodes.requestCode(dto.phone, purpose);
  }

  @Public()
  @Post("phone/verify-code")
  @ApiOperation({
    summary: "Проверить SMS-код (без создания аккаунта, для проверки номера)",
  })
  async verifyPhoneCode(@Body() dto: VerifyPhoneCodeDto) {
    const purpose = (dto.purpose ?? "REGISTRATION") as PhoneVerificationPurpose;
    const phone = await this.phoneCodes.verifyCode(
      dto.phone,
      purpose,
      dto.code,
    );
    return { phoneVerified: true, phone };
  }

  @Public()
  @Post("register/email")
  @ApiOperation({
    summary: "Регистрация по e-mail; телефон обязателен и подтверждается кодом",
  })
  async registerEmail(@Body() dto: RegisterEmailDto, @Req() req: Request) {
    return this.auth.registerEmail({
      email: dto.email,
      password: dto.password,
      phone: dto.phone,
      phoneCode: dto.phoneCode,
      birthDate: dto.birthDate,
      ctx: ctxOf(req),
    });
  }

  @Public()
  @Post("login/email")
  @RateLimit({ name: "auth.login", limit: 20, windowSec: 300 })
  @ApiOperation({ summary: "Вход по e-mail и паролю" })
  async loginEmail(@Body() dto: LoginEmailDto, @Req() req: Request) {
    return this.auth.loginEmail({
      email: dto.email,
      password: dto.password,
      ctx: ctxOf(req),
    });
  }

  @Public()
  @Post("login/phone")
  @ApiOperation({ summary: "Вход по телефону и SMS-коду" })
  async loginPhone(@Body() dto: LoginPhoneDto, @Req() req: Request) {
    return this.auth.loginPhone({
      phone: dto.phone,
      code: dto.code,
      ctx: ctxOf(req),
    });
  }

  @Public()
  @Post("social")
  @ApiOperation({
    summary:
      "Соц. вход Apple/Google/VK (если телефона нет — идентичность сохраняется, токенов нет)",
  })
  async social(@Body() dto: SocialLoginDto, @Req() req: Request) {
    return this.auth.socialStart({
      provider: dto.provider,
      idToken: dto.idToken,
      phone: dto.phone,
      phoneCode: dto.phoneCode,
      birthDate: dto.birthDate,
      ctx: ctxOf(req),
    });
  }

  @Public()
  @Post("refresh")
  @ApiOperation({ summary: "Ротация refresh-токена" })
  async refreshToken(@Body() dto: RefreshDto, @Req() req: Request) {
    return this.auth.refresh(dto.refreshToken, ctxOf(req));
  }

  @ApiBearerAuth()
  @Post("logout")
  @ApiOperation({ summary: "Выход из текущей сессии" })
  async logout(@CurrentUser() user: AuthUser) {
    await this.auth.logout(user.sessionId, user.userId);
    return { loggedOut: true };
  }

  @ApiBearerAuth()
  @Post("logout-all")
  @ApiOperation({ summary: "Выход из всех сессий" })
  async logoutAll(@CurrentUser() user: AuthUser) {
    return this.auth.logoutAll(user.userId);
  }

  @ApiBearerAuth()
  @Get("me")
  @ApiOperation({ summary: "Текущий пользователь и шаг регистрации" })
  async me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.userId);
  }

  @ApiBearerAuth()
  @Post("birthdate")
  @ApiOperation({
    summary: "Задать дату рождения один раз (18+ проверяется на сервере)",
  })
  async birthdate(
    @Body() dto: CompleteBirthdateDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.auth.completeBirthdate(user.userId, dto.birthDate);
  }
}
