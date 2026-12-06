import { Module } from '@nestjs/common';
import { MediaStorageService } from './media-storage.service';

/** Хранилище медиа (без контроллеров): отдача файлов живёт в ProfilesModule, где есть права доступа. */
@Module({
  providers: [MediaStorageService],
  exports: [MediaStorageService],
})
export class MediaModule {}
