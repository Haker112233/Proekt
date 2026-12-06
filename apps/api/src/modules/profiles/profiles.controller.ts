import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { User } from "@prisma/client";
import {
  AuthUser,
  CurrentUser,
} from "../../common/decorators/current-user.decorator";
import { RequiresPhoneVerified } from "../../common/decorators/auth.decorators";
import { AppError, ErrorCodes, notFound } from "../../common/errors/app-error";
import { PrismaService } from "../../prisma/prisma.service";
import {
  PublishProfileDto,
  ReorderMediaDto,
  SetMainPhotoDto,
  UpdateLocationDto,
  UpdatePreferencesDto,
  UpdateProfileDto,
} from "./dto/profile.dto";
import { MediaService } from "./media.service";
import { ProfilesService } from "./profiles.service";

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

@ApiTags("profiles")
@ApiBearerAuth()
@Controller("profiles")
export class ProfilesController {
  constructor(
    private readonly profiles: ProfilesService,
    private readonly media: MediaService,
    private readonly prisma: PrismaService,
  ) {}

  private async user(auth: AuthUser): Promise<User> {
    const user = await this.prisma.user.findUnique({
      where: { id: auth.userId },
    });
    if (!user) throw notFound("Пользователь");
    return user;
  }

  @Get("catalogs")
  @ApiOperation({
    summary:
      "Справочники анкеты: интересы, цели, семейное положение, версии документов",
  })
  catalogs() {
    return this.profiles.catalogs();
  }

  @Get("me")
  @RequiresPhoneVerified()
  @ApiOperation({ summary: "Моя анкета (404 до первого сохранения)" })
  async myProfile(@CurrentUser() auth: AuthUser) {
    const profile = await this.profiles.getMyProfile(auth.userId);
    const [interests, goals] = await Promise.all([
      this.prisma.profileInterest.findMany({
        where: { profileId: profile.id },
        include: { interest: true },
      }),
      this.prisma.profileGoal.findMany({
        where: { profileId: profile.id },
        include: { goal: true },
      }),
    ]);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: { birthDate: true },
    });
    return {
      profile: {
        ...profile,
        // Точные координаты в ответ не включаем нигде.
        birthDate: user.birthDate?.toISOString().slice(0, 10) ?? null,
      },
      interestCodes: interests.map((i) => i.interest.code),
      goals: goals.map((g) => g.goal.code),
    };
  }

  @Patch("me")
  @RequiresPhoneVerified()
  @ApiOperation({
    summary: "Обновить анкету (пол обязателен при первом сохранении)",
  })
  async updateProfile(
    @CurrentUser() auth: AuthUser,
    @Body() dto: UpdateProfileDto,
  ) {
    const user = await this.user(auth);
    const profile = await this.profiles.updateMyProfile(user, dto);
    return { profile };
  }

  @Post("me/location")
  @RequiresPhoneVerified()
  @ApiOperation({
    summary:
      "Сохранить координаты (приватно; наружу отдаётся только примерно расстояние)",
  })
  async updateLocation(
    @CurrentUser() auth: AuthUser,
    @Body() dto: UpdateLocationDto,
  ) {
    const user = await this.user(auth);
    await this.profiles.updateLocation(user, dto);
    return { saved: true };
  }

  @Patch("me/preferences")
  @RequiresPhoneVerified()
  @ApiOperation({
    summary:
      "Настройки фильтров знакомств (возраст, пол, расстояние, город, интересы, цели)",
  })
  async updatePreferences(
    @CurrentUser() auth: AuthUser,
    @Body() dto: UpdatePreferencesDto,
  ) {
    const user = await this.user(auth);
    await this.profiles.updatePreferences(user, dto);
    return { saved: true };
  }

  @Post("me/pause")
  @RequiresPhoneVerified()
  @ApiOperation({ summary: "Скрыть анкету из выдачи (пауза)" })
  async pause(@CurrentUser() auth: AuthUser) {
    const user = await this.user(auth);
    const profile = await this.profiles.setPaused(user, true);
    return { isPaused: profile.isPaused };
  }

  @Post("me/resume")
  @RequiresPhoneVerified()
  @ApiOperation({ summary: "Вернуть анкету в выдачу" })
  async resume(@CurrentUser() auth: AuthUser) {
    const user = await this.user(auth);
    const profile = await this.profiles.setPaused(user, false);
    return { isPaused: profile.isPaused };
  }

  @Post("me/publish")
  @RequiresPhoneVerified()
  @ApiOperation({
    summary:
      "Опубликовать анкету: принятие документов + обязательные поля + фото",
  })
  async publish(@CurrentUser() auth: AuthUser, @Body() dto: PublishProfileDto) {
    const user = await this.user(auth);
    const profile = await this.profiles.publish(user, {
      terms: dto.termsAccepted,
      privacy: dto.privacyPolicyAccepted,
      pdConsent: dto.pdConsentAccepted,
      communityRules: dto.communityRulesAccepted,
    });
    return { profile, published: true };
  }

  // ── Медиа ──

  @Get("me/media")
  @RequiresPhoneVerified()
  @ApiOperation({ summary: "Мои фото/видео, порядок, главное фото, лимиты" })
  mediaList(@CurrentUser() auth: AuthUser) {
    return this.media.listMedia(auth.userId);
  }

  @Post("me/media/photos")
  @RequiresPhoneVerified()
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  @ApiConsumes("multipart/form-data")
  @ApiOperation({
    summary:
      "Загрузить фото (JPEG/PNG/WEBP; сигнатура проверяется сервером; максимум 10)",
  })
  async uploadPhoto(
    @CurrentUser() auth: AuthUser,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string },
  ) {
    if (!file)
      throw new AppError(
        ErrorCodes.VALIDATION,
        "Файл не передан (поле file)",
        400,
      );
    const photo = await this.media.addPhoto(auth.userId, {
      buffer: file.buffer,
      declaredMime: file.mimetype,
    });
    return { photo: { id: photo.id, sortOrder: photo.sortOrder } };
  }

  @Post("me/media/videos")
  @RequiresPhoneVerified()
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  @ApiOperation({ summary: "Загрузить короткое видео (MP4/MOV, ≤300 c)" })
  async uploadVideo(
    @CurrentUser() auth: AuthUser,
    @Body("durationSec") durationSec?: string,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string },
  ) {
    if (!file)
      throw new AppError(
        ErrorCodes.VALIDATION,
        "Файл не передан (поле file)",
        400,
      );
    const video = await this.media.addVideo(auth.userId, {
      buffer: file.buffer,
      declaredMime: file.mimetype,
      durationSec: durationSec ? Number(durationSec) : undefined,
    });
    return { video: { id: video.id, durationSec: video.durationSec } };
  }

  @Delete("me/media/photos/:id")
  @HttpCode(204)
  @RequiresPhoneVerified()
  @ApiOperation({
    summary: "Удалить фото; главное фото переключится на первое оставшееся",
  })
  async deletePhoto(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
  ): Promise<void> {
    await this.media.removePhoto(auth.userId, id);
  }

  @Delete("me/media/videos/:id")
  @HttpCode(204)
  @RequiresPhoneVerified()
  @ApiOperation({ summary: "Удалить видео" })
  async deleteVideo(
    @CurrentUser() auth: AuthUser,
    @Param("id") id: string,
  ): Promise<void> {
    await this.media.removeVideo(auth.userId, id);
  }

  @Patch("me/media/photos/order")
  @RequiresPhoneVerified()
  @ApiOperation({
    summary: "Порядок фото (drag-and-drop): полный список id в новом порядке",
  })
  async reorder(@CurrentUser() auth: AuthUser, @Body() dto: ReorderMediaDto) {
    const photos = await this.media.reorderPhotos(auth.userId, dto.ids);
    return {
      photos: photos.map((p) => ({ id: p.id, sortOrder: p.sortOrder })),
    };
  }

  @Patch("me/media/main-photo")
  @RequiresPhoneVerified()
  @ApiOperation({ summary: "Выбрать главное фото" })
  async setMain(@CurrentUser() auth: AuthUser, @Body() dto: SetMainPhotoDto) {
    await this.media.setMainPhoto(auth.userId, dto.photoId);
    return { mainPhotoId: dto.photoId };
  }
}
