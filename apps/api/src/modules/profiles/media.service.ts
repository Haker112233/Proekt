import { Injectable, Logger } from '@nestjs/common';
import { MediaModerationStatus, ProfilePhoto, ProfileVideo } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { AppError, ErrorCodes, badRequest, notFound } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { extForMime, MediaStorageService } from '../media/media-storage.service';
import { ProfilesService } from './profiles.service';
import { publicMediaUrl } from '../media/media-url';

export const MAX_PHOTOS = 10;
export const MAX_VIDEO_SECONDS = 300;

export interface UploadFileInput {
  buffer: Buffer;
  /** Заявленный клиентом MIME; сервер проверяет magic bytes и не доверяет заявлению. */
  declaredMime: string;
  /** Длительность видео в секундах (из метаданных клиента); сервер проверяет верхний предел. */
  durationSec?: number;
}

/**
 * Фото/видео профиля: лимиты 10 фото и ≤300 c видео, проверка содержимого по сигнатуре,
 * порядок (drag-and-drop), главное фото. Медиа не публичное: наружу — URL API,
 * который проверяет права доступа (Этап 4), S3+signed URL подключаются на инфраструктуре (Q10).
 */
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: MediaStorageService,
    private readonly profiles: ProfilesService,
    private readonly audit: AuditService,
  ) {}

  async addPhoto(userId: string, file: UploadFileInput): Promise<ProfilePhoto> {
    const profile = await this.profiles.getMyProfile(userId);
    const count = await this.prisma.profilePhoto.count({ where: { profileId: profile.id } });
    if (count >= MAX_PHOTOS) {
      throw badRequest(`Максимум ${MAX_PHOTOS} фото в анкете`, ErrorCodes.VALIDATION);
    }
    if (file.buffer.length > this.storage.limits.maxImageBytes) {
      throw badRequest(
        `Файл больше ${Math.round(this.storage.limits.maxImageBytes / 1024 / 1024)} МБ`,
        ErrorCodes.VALIDATION,
      );
    }
    const mime = this.storage.detectImageMime(file.buffer);
    if (!mime) {
      throw badRequest('Допустимы только JPEG/PNG/WEBP; содержимое файла не соответствует изображению', ErrorCodes.VALIDATION);
    }
    const stored = await this.storage.save(file.buffer, mime, extForMime(mime));
    try {
      const photo = await this.prisma.profilePhoto.create({
        data: {
          profileId: profile.id,
          storageKey: stored.key,
          mimeType: mime,
          sizeBytes: BigInt(stored.sizeBytes),
          sortOrder: count,
          // Автопубликация без модерации: статус APPROVED только для файлов, прошедших проверку сигнатуры;
          // полноценная ИИ-проверка содержимого — Этап 11 (см. ограничения в PROJECT_STATUS).
          moderationStatus: MediaModerationStatus.APPROVED,
        },
      });
      // Первое фото автоматически становится главным.
      if (!profile.mainPhotoId) {
        await this.prisma.profile.update({ where: { id: profile.id }, data: { mainPhotoId: photo.id } });
      }
      await this.profiles.recalculateCompleteness(profile.id);
      return photo;
    } catch (error) {
      await this.storage.remove(stored.key);
      throw error;
    }
  }

  async addVideo(userId: string, file: UploadFileInput): Promise<ProfileVideo> {
    const profile = await this.profiles.getMyProfile(userId);
    if (!file.durationSec || file.durationSec <= 0) {
      throw badRequest('Для видео обязательна длительность (durationSec)', ErrorCodes.VALIDATION);
    }
    if (file.durationSec > MAX_VIDEO_SECONDS) {
      throw badRequest(`Видео длиннее ${MAX_VIDEO_SECONDS} секунд запрещено`, ErrorCodes.VALIDATION);
    }
    if (file.buffer.length > this.storage.limits.maxVideoBytes) {
      throw badRequest(
        `Видео больше ${Math.round(this.storage.limits.maxVideoBytes / 1024 / 1024)} МБ`,
        ErrorCodes.VALIDATION,
      );
    }
    const mime = this.storage.detectVideoMime(file.buffer);
    if (!mime) {
      throw badRequest('Допустимы только MP4/MOV; содержимое файла не соответствует видео', ErrorCodes.VALIDATION);
    }
    const stored = await this.storage.save(file.buffer, mime, extForMime(mime));
    const count = await this.prisma.profileVideo.count({ where: { profileId: profile.id } });
    try {
      const video = await this.prisma.profileVideo.create({
        data: {
          profileId: profile.id,
          storageKey: stored.key,
          mimeType: mime,
          sizeBytes: BigInt(stored.sizeBytes),
          durationSec: file.durationSec,
          sortOrder: count,
          moderationStatus: MediaModerationStatus.APPROVED,
        },
      });
      await this.profiles.recalculateCompleteness(profile.id);
      return video;
    } catch (error) {
      await this.storage.remove(stored.key);
      throw error;
    }
  }

  async removePhoto(userId: string, photoId: string): Promise<void> {
    const profile = await this.profiles.getMyProfile(userId);
    const photo = await this.prisma.profilePhoto.findFirst({ where: { id: photoId, profileId: profile.id } });
    if (!photo) throw notFound('Фото');
    await this.prisma.$transaction(async (tx) => {
      if (profile.mainPhotoId === photo.id) {
        await tx.profile.update({ where: { id: profile.id }, data: { mainPhotoId: null } });
      }
      await tx.profilePhoto.delete({ where: { id: photo.id } });
    });
    await this.storage.remove(photo.storageKey);
    // Новое главное фото — первое оставшееся.
    const rest = await this.prisma.profilePhoto.findFirst({ where: { profileId: profile.id }, orderBy: { sortOrder: 'asc' } });
    if (rest) {
      await this.prisma.profile.update({ where: { id: profile.id }, data: { mainPhotoId: rest.id } });
    }
    await this.profiles.recalculateCompleteness(profile.id);
  }

  async removeVideo(userId: string, videoId: string): Promise<void> {
    const profile = await this.profiles.getMyProfile(userId);
    const video = await this.prisma.profileVideo.findFirst({ where: { id: videoId, profileId: profile.id } });
    if (!video) throw notFound('Видео');
    await this.prisma.profileVideo.delete({ where: { id: video.id } });
    await this.storage.remove(video.storageKey);
    await this.profiles.recalculateCompleteness(profile.id);
  }

  /** Порядок фото (drag-and-drop): принимаем полный список id фото пользователя. */
  async reorderPhotos(userId: string, ids: string[]): Promise<ProfilePhoto[]> {
    const profile = await this.profiles.getMyProfile(userId);
    const photos = await this.prisma.profilePhoto.findMany({ where: { profileId: profile.id }, select: { id: true } });
    const known = new Set(photos.map((p) => p.id));
    if (ids.length !== known.size || ids.some((id) => !known.has(id))) {
      throw badRequest('Список должен содержать все id фото анкеты без повторов', ErrorCodes.VALIDATION);
    }
    if (new Set(ids).size !== ids.length) {
      throw badRequest('Повторяющиеся id в списке порядка', ErrorCodes.VALIDATION);
    }
    await this.prisma.$transaction(
      ids.map((id, index) => this.prisma.profilePhoto.update({ where: { id }, data: { sortOrder: index } })),
    );
    return this.prisma.profilePhoto.findMany({ where: { profileId: profile.id }, orderBy: { sortOrder: 'asc' } });
  }

  async setMainPhoto(userId: string, photoId: string): Promise<void> {
    const profile = await this.profiles.getMyProfile(userId);
    const photo = await this.prisma.profilePhoto.findFirst({ where: { id: photoId, profileId: profile.id } });
    if (!photo) throw notFound('Фото');
    await this.prisma.profile.update({ where: { id: profile.id }, data: { mainPhotoId: photo.id } });
  }

  /** Метаданные медиа для владельца (URL отдаёт контроллер). */
  async listMedia(userId: string) {
    const profile = await this.profiles.getMyProfile(userId);
    const [photos, videos] = await Promise.all([
      this.prisma.profilePhoto.findMany({ where: { profileId: profile.id }, orderBy: { sortOrder: 'asc' } }),
      this.prisma.profileVideo.findMany({ where: { profileId: profile.id }, orderBy: { sortOrder: 'asc' } }),
    ]);
    return {
      mainPhotoId: profile.mainPhotoId,
      photos: photos.map((p) => ({
        id: p.id,
        url: publicMediaUrl('photo', p.id),
        mimeType: p.mimeType,
        sizeBytes: Number(p.sizeBytes),
        sortOrder: p.sortOrder,
        isMain: p.id === profile.mainPhotoId,
      })),
      videos: videos.map((v) => ({
        id: v.id,
        url: publicMediaUrl('video', v.id),
        mimeType: v.mimeType,
        sizeBytes: Number(v.sizeBytes),
        durationSec: v.durationSec,
        sortOrder: v.sortOrder,
      })),
      limits: { maxPhotos: MAX_PHOTOS, maxVideoSec: MAX_VIDEO_SECONDS },
    };
  }

  /**
   * Отдача файла с проверкой прав.
   * Правила Этапа 4: владелец видит всё; чужие фото — только если анкета опубликована
   * и не скрыта; чужие видео-URL проверяются так же (более тонкие уровни доступа — Этап 8/11).
   * Файлы не раздаются публичной статикой: только через этот метод.
   */
  async readPhotoForUser(photoId: string, viewerUserId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const photo = await this.prisma.profilePhoto.findUnique({ where: { id: photoId }, include: { profile: true } });
    if (!photo) throw notFound('Фото');
    await this.assertCanView(photo.profile.userId, photo.profile.isPaused, viewerUserId);
    if (!(await this.storage.exists(photo.storageKey))) throw notFound('Файл');
    return { buffer: await this.storage.read(photo.storageKey), mimeType: photo.mimeType };
  }

  async readVideoForUser(videoId: string, viewerUserId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const video = await this.prisma.profileVideo.findUnique({ where: { id: videoId }, include: { profile: true } });
    if (!video) throw notFound('Видео');
    await this.assertCanView(video.profile.userId, video.profile.isPaused, viewerUserId);
    if (!(await this.storage.exists(video.storageKey))) throw notFound('Файл');
    return { buffer: await this.storage.read(video.storageKey), mimeType: video.mimeType };
  }

  private async assertCanView(ownerUserId: string, ownerPaused: boolean, viewerUserId: string): Promise<void> {
    if (ownerUserId === viewerUserId) return;
    // Чужие медиа — только для активных (опубликованных) анкет.
    const owner = await this.prisma.user.findUnique({ where: { id: ownerUserId }, select: { status: true } });
    if (!owner || owner.status !== 'ACTIVE' || ownerPaused) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Фото not found', 404);
    }
  }
}
