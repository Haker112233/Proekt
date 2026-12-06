import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";
import { Public } from "../../common/decorators/auth.decorators";
import { StaffAuthGuard } from "../../common/guards/staff-auth.guard";
import { CurrentStaff } from "../../common/decorators/staff-current.decorator";
import {
  StaffRoles,
  StaffUserCtx,
} from "../../common/decorators/staff.decorators";
import { StaffService } from "./staff.service";

class CreateStaffDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(8) @MaxLength(128) password!: string;
  @IsIn(["SUPER_ADMIN", "ADMIN", "MODERATOR", "SUPPORT", "ANALYST"]) role!:
    "SUPER_ADMIN" | "ADMIN" | "MODERATOR" | "SUPPORT" | "ANALYST";
}

class StaffLoginDto {
  @IsEmail() email!: string;
  @IsString() password!: string;
}

class MfaDto {
  @IsString() challengeToken!: string;
  @IsString() code!: string;
}

class MfaRequestDto {
  @IsString() challengeToken!: string;
}

class BootstrapDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(8) @MaxLength(128) password!: string;
}

class ActiveDto {
  @IsBoolean() isActive!: boolean;
}

/**
 * Управление персоналом (SUPER_ADMIN) и вход staff.
 * Вход/выход — публичные маршруты (без пользовательского токена),
 * всё остальное — только SUPER_ADMIN.
 */
@ApiTags("staff")
@Public() // пользовательский guard не применяется; защита — StaffAuthGuard на отдельных маршрутах
@Controller("admin/staff")
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Public()
  @Post("login")
  @HttpCode(200)
  @ApiOperation({
    summary: "Вход сотрудника (админ-панель); при включённой MFA — challenge",
  })
  login(@Body() dto: StaffLoginDto) {
    return this.staff.login(dto.email, dto.password);
  }

  @Public()
  @Post("mfa/request")
  @HttpCode(200)
  @ApiOperation({
    summary: "dev-режим: получить MFA-код (только STAFF_MFA_DEV=true)",
  })
  requestMfa(@Body() dto: MfaRequestDto) {
    return this.staff.requestDevMfa(dto.challengeToken);
  }

  @Public()
  @Post("mfa/verify")
  @HttpCode(200)
  @ApiOperation({ summary: "Проверить MFA-код и получить токен персонала" })
  verifyMfa(@Body() dto: MfaDto) {
    return this.staff.verifyMfa(dto.challengeToken, dto.code);
  }

  @Public()
  @Post("bootstrap")
  @HttpCode(201)
  @ApiOperation({
    summary:
      "Создать первого SUPER_ADMIN (работает только пока сотрудников нет)",
  })
  bootstrap(@Body() dto: BootstrapDto) {
    return this.staff.bootstrapSuperAdmin(dto);
  }

  @Post()
  @UseGuards(StaffAuthGuard)
  @StaffRoles("SUPER_ADMIN")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Создать сотрудника (только SUPER_ADMIN)" })
  create(@CurrentStaff() staff?: StaffUserCtx, @Body() dto?: CreateStaffDto) {
    return this.staff.createStaff(staff!.staffUserId, dto!);
  }

  @Get()
  @UseGuards(StaffAuthGuard)
  @StaffRoles("SUPER_ADMIN")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Список сотрудников" })
  list() {
    return this.staff.listStaff();
  }

  @Patch(":id/active")
  @UseGuards(StaffAuthGuard)
  @StaffRoles("SUPER_ADMIN")
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Включить/отключить сотрудника (сессии отзываются)",
  })
  setActive(
    @CurrentStaff() staff: StaffUserCtx,
    @Param("id") id: string,
    @Body() dto: ActiveDto,
  ) {
    return this.staff.setActive(staff.staffUserId, id, dto.isActive);
  }

  @Get("me")
  @UseGuards(StaffAuthGuard)
  @StaffRoles("SUPPORT")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Текущий сотрудник" })
  me(@CurrentStaff() staff: StaffUserCtx) {
    return this.staff.me(staff.staffUserId);
  }
}
