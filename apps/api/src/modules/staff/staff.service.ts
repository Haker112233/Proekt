import { Injectable, Logger } from "@nestjs/common";
import { StaffRole } from "@prisma/client";
import { JwtService } from "@nestjs/jwt";
import { randomInt } from "node:crypto";
import { AuditService } from "../../common/audit/audit.service";
import {
  AppError,
  ErrorCodes,
  forbidden,
  notFound,
  unauthorized,
} from "../../common/errors/app-error";
import { randomToken, sha256Hex } from "../../common/utils/hash.util";
import { PrismaService } from "../../prisma/prisma.service";
import { PasswordService } from "../auth/password.service";

export interface StaffPrincipal {
  staffUserId: string;
  role: StaffRole;
  email: string;
}

/**
 * Персонал (staff) и RBAC (Этап 11).
 * - Отдельная таблица StaffUser: сотрудники не смешиваются с пользователями.
 * - Пароль — bcrypt; MFA обязательна для ADMIN/SUPER_ADMIN в production,
 *   в dev-режиме включается флагом STAFF_MFA_DEV=true (код пишется в лог).
 * - Access-токен персонала подписывается тем же секретом, но с aud='staff'
 *   и ролью в payload; guard проверяет роль на сервере при каждом запросе.
 * - Каждое действие персонала пишется в AuditLog (staffUserId).
 */
@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {}

  private secret(): string {
    const s = process.env.JWT_ACCESS_SECRET;
    if (!s) throw new Error("JWT_ACCESS_SECRET is not configured");
    return s;
  }

  /** Создание сотрудника — только SUPER_ADMIN (проверяется контроллером). */
  async createStaff(
    actorId: string,
    dto: { email: string; password: string; role: StaffRole },
  ) {
    if (!this.passwords.validatePolicy(dto.password)) {
      throw new AppError(
        ErrorCodes.VALIDATION,
        "Пароль должен быть 8–128 символов",
        400,
      );
    }
    const hash = await this.passwords.hash(dto.password);
    const staff = await this.prisma.staffUser.create({
      data: {
        email: dto.email.toLowerCase(),
        passwordHash: hash,
        role: dto.role,
      },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    });
    await this.audit.log({
      actorType: "STAFF",
      actorId,
      action: "staff.created",
      targetType: "staff_user",
      targetId: staff.id,
      metadata: { role: dto.role },
    });
    return staff;
  }

  /** Bootstrap первого SUPER_ADMIN (только если сотрудников нет вовсе). */
  async bootstrapSuperAdmin(dto: { email: string; password: string }) {
    const count = await this.prisma.staffUser.count();
    if (count > 0)
      throw forbidden(
        "Сотрудники уже существуют: создание только через SUPER_ADMIN",
        ErrorCodes.FORBIDDEN,
      );
    if (!this.passwords.validatePolicy(dto.password))
      throw new AppError(
        ErrorCodes.VALIDATION,
        "Пароль должен быть 8–128 символов",
        400,
      );
    const hash = await this.passwords.hash(dto.password);
    const staff = await this.prisma.staffUser.create({
      data: {
        email: dto.email.toLowerCase(),
        passwordHash: hash,
        role: "SUPER_ADMIN",
      },
      select: { id: true, email: true, role: true },
    });
    await this.audit.log({
      actorType: "SYSTEM",
      action: "staff.bootstrap_super_admin",
      targetType: "staff_user",
      targetId: staff.id,
    });
    return staff;
  }

  async listStaff() {
    return this.prisma.staffUser.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        mfaEnabled: true,
        lastLoginAt: true,
        createdAt: true,
      },
    });
  }

  async setActive(actorId: string, staffId: string, isActive: boolean) {
    const staff = await this.prisma.staffUser.findUnique({
      where: { id: staffId },
    });
    if (!staff) throw notFound("Сотрудник");
    if (staff.id === actorId && !isActive)
      throw forbidden("Нельзя отключить самого себя", ErrorCodes.FORBIDDEN);
    const updated = await this.prisma.staffUser.update({
      where: { id: staffId },
      data: { isActive },
    });
    if (!isActive)
      await this.prisma.staffSession.updateMany({
        where: { staffUserId: staffId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    await this.audit.log({
      actorType: "STAFF",
      actorId,
      action: isActive ? "staff.activated" : "staff.deactivated",
      targetType: "staff_user",
      targetId: staffId,
    });
    return { id: updated.id, isActive: updated.isActive };
  }

  /** Вход. Возвращает access и (для MFA-включённых) требует код отдельным шагом. */
  async login(
    email: string,
    password: string,
  ): Promise<{
    accessToken?: string;
    mfaRequired?: boolean;
    challengeToken?: string;
    role?: StaffRole;
  }> {
    const staff = await this.prisma.staffUser.findUnique({
      where: { email: email.toLowerCase() },
    });
    // Одинаковый ответ на «нет пользователя» и «неверный пароль».
    const ok = staff
      ? await this.passwords.verify(password, staff.passwordHash)
      : false;
    if (!staff || !ok || !staff.isActive) {
      await this.audit.log({
        actorType: "STAFF",
        actorId: null,
        action: "staff.login_failed",
        metadata: { emailDomain: email.split("@")[1] ?? "" },
      });
      throw unauthorized("Неверные учётные данные", ErrorCodes.UNAUTHORIZED);
    }
    await this.prisma.staffUser.update({
      where: { id: staff.id },
      data: { lastLoginAt: new Date() },
    });
    if (staff.mfaEnabled) {
      const challengeToken = await this.jwt.signAsync(
        { sub: staff.id, typ: "staff_mfa" },
        { secret: this.secret(), expiresIn: "5m" },
      );
      await this.audit.log({
        actorType: "STAFF",
        actorId: staff.id,
        action: "staff.mfa_challenge",
        targetType: "staff_user",
        targetId: staff.id,
      });
      return { mfaRequired: true, challengeToken };
    }
    const accessToken = await this.issueToken(staff);
    await this.audit.log({
      actorType: "STAFF",
      actorId: staff.id,
      action: "staff.login",
      targetType: "staff_user",
      targetId: staff.id,
      metadata: { role: staff.role },
    });
    return { accessToken, role: staff.role };
  }

  /**
   * dev-режим MFA: серверный код хранится в памяти процесса и пишется в лог
   * ТОЛЬКО при STAFF_MFA_DEV=true. Реальный TOTP/аппаратный ключ — production-
   * требование, не реализовано (см. docs).
   */
  private devCodes = new Map<string, { code: string; expiresAt: number }>();

  async requestDevMfa(challengeToken: string) {
    if (process.env.STAFF_MFA_DEV !== "true")
      throw forbidden(
        "MFA-код отправляется только в dev-режиме",
        ErrorCodes.FORBIDDEN,
      );
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(challengeToken, {
        secret: this.secret(),
      });
    } catch {
      throw unauthorized("Challenge истёк", ErrorCodes.TOKEN_INVALID);
    }
    if (payload?.typ !== "staff_mfa" || typeof payload.sub !== "string")
      throw unauthorized("Неверный challenge", ErrorCodes.TOKEN_INVALID);
    const code = String(randomInt(100000, 999999));
    this.devCodes.set(payload.sub, {
      code,
      expiresAt: Date.now() + 5 * 60_000,
    });
    this.logger.log(`[dev-mfa] код для сотрудника ${payload.sub}: ${code}`);
    return { sent: true, devCode: code }; // dev-режим честно возвращает код; в production возвращать нельзя
  }

  async verifyMfa(challengeToken: string, code: string) {
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(challengeToken, {
        secret: this.secret(),
      });
    } catch {
      throw unauthorized("Challenge истёк", ErrorCodes.TOKEN_INVALID);
    }
    if (payload?.typ !== "staff_mfa" || typeof payload.sub !== "string")
      throw unauthorized("Неверный challenge", ErrorCodes.TOKEN_INVALID);
    const entry = this.devCodes.get(payload.sub);
    if (!entry || entry.code !== code || entry.expiresAt < Date.now())
      throw unauthorized("Неверный код", ErrorCodes.UNAUTHORIZED);
    this.devCodes.delete(payload.sub);
    const staff = await this.prisma.staffUser.findUnique({
      where: { id: payload.sub },
    });
    if (!staff || !staff.isActive)
      throw unauthorized("Сотрудник недоступен", ErrorCodes.UNAUTHORIZED);
    const accessToken = await this.issueToken(staff);
    await this.audit.log({
      actorType: "STAFF",
      actorId: staff.id,
      action: "staff.login_mfa",
      targetType: "staff_user",
      targetId: staff.id,
    });
    return { accessToken, role: staff.role };
  }

  private async issueToken(staff: {
    id: string;
    email: string;
    role: StaffRole;
  }): Promise<string> {
    return this.jwt.signAsync(
      { sub: staff.id, aud: "staff", role: staff.role, email: staff.email },
      { secret: this.secret(), expiresIn: "8h" },
    );
  }

  async verifyToken(token: string): Promise<StaffPrincipal | null> {
    try {
      const payload = await this.jwt.verifyAsync(token, {
        secret: this.secret(),
      });
      if (payload?.aud !== "staff" || typeof payload.sub !== "string")
        return null;
      const staff = await this.prisma.staffUser.findUnique({
        where: { id: payload.sub },
        select: { id: true, email: true, role: true, isActive: true },
      });
      if (!staff || !staff.isActive) return null;
      return { staffUserId: staff.id, role: staff.role, email: staff.email };
    } catch {
      return null;
    }
  }

  async me(staffUserId: string) {
    const s = await this.prisma.staffUser.findUnique({
      where: { id: staffUserId },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        mfaEnabled: true,
        lastLoginAt: true,
      },
    });
    if (!s) throw notFound("Сотрудник");
    return s;
  }
}

/** Иерархия ролей: каждое действие сравнивается по числовому весу. */
export const ROLE_WEIGHT: Record<StaffRole, number> = {
  SUPPORT: 1,
  ANALYST: 2,
  MODERATOR: 3,
  ADMIN: 4,
  SUPER_ADMIN: 5,
};
