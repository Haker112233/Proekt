import { Logger } from '@nestjs/common';

export type StorageDriver = 'local-dev' | 's3';

export interface StorageConfig {
  driver: StorageDriver;
  /** Папка локального dev-хранилища (вне public-стататики, отдача только через API). */
  localDir: string;
  /** Пределы для проверки MIME/размера на сервере (клиентские ограничения не считаются доверенными). */
  maxImageBytes: number;
  maxVideoBytes: number;
}

/**
 * Выбор хранилища медиа.
 * production-хранилище S3 НЕ выбрано и не оплачено (Q10): по умолчанию включён
 * local-dev драйвер (файлы на диске, отдача только через API с проверкой прав).
 * S3 включается только при явных S3_* переменных; при их отсутствии — ошибка запуска,
 * а не тихая подмена драйвера.
 */
export function loadStorageConfig(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const logger = new Logger('StorageConfig');
  const requested = (env.MEDIA_STORAGE_DRIVER ?? 'local-dev').toLowerCase();
  const maxImageBytes = Number(env.MEDIA_MAX_IMAGE_BYTES ?? 10 * 1024 * 1024);
  const maxVideoBytes = Number(env.MEDIA_MAX_VIDEO_BYTES ?? 100 * 1024 * 1024);

  if (requested === 's3') {
    const missing = ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter((k) => !env[k]?.trim());
    if (missing.length > 0) {
      throw new Error(`MEDIA_STORAGE_DRIVER=s3 requires: ${missing.join(', ')} (Q10: облачный провайдер не выбран)`);
    }
    logger.warn('S3-хранилище сконфигурировано, но S3-драйвер ещё не реализован на Этапе 4 — используйте local-dev до подключения облака.');
    throw new Error('S3-драйвер не реализован: подключение облака не согласовано (см. PROJECT_STATUS, Q10).');
  }
  if (requested !== 'local-dev') {
    throw new Error(`Unknown MEDIA_STORAGE_DRIVER=${requested}`);
  }
  const localDir = env.MEDIA_LOCAL_DIR ?? '.media-dev';
  if (env.NODE_ENV === 'production' && !env.MEDIA_LOCAL_ALLOW_IN_PROD) {
    throw new Error('local-dev хранилище запрещено в production: требуется S3-провайдер (Q10)');
  }
  logger.warn(`Медиа: local-dev хранилище в "${localDir}" (dev-only; данные не переживут удаление рабочей папки)`);
  return { driver: 'local-dev', localDir, maxImageBytes, maxVideoBytes };
}
