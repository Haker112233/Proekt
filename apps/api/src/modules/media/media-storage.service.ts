import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { loadStorageConfig, StorageConfig } from '../../config/storage.config';

export interface StoredFile {
  key: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Хранилище медиа.
 * Этап 4: local-dev драйвер (файлы вне статики; наружу — только через API с проверкой прав).
 * S3-драйвер подключается на этапе инфраструктуры (Q10, облако не выбрано и не оплачено).
 * Ключи генерируются сервером; имя файла клиента в путь не попадает (path traversal исключён).
 */
@Injectable()
export class MediaStorageService implements OnModuleInit {
  private readonly logger = new Logger(MediaStorageService.name);
  private readonly config: StorageConfig = loadStorageConfig();
  private root!: string;

  async onModuleInit(): Promise<void> {
    this.root = resolve(this.config.localDir);
    await mkdir(this.root, { recursive: true });
    this.logger.log(`Media storage driver=${this.config.driver} root=${this.root}`);
  }

  get driver(): string {
    return this.config.driver;
  }

  get limits(): { maxImageBytes: number; maxVideoBytes: number } {
    return { maxImageBytes: this.config.maxImageBytes, maxVideoBytes: this.config.maxVideoBytes };
  }

  /** Сохранить поток/буфер под сгенерированным ключом. */
  async save(buffer: Buffer, mimeType: string, ext: string): Promise<StoredFile> {
    const key = `${new Date().toISOString().slice(0, 10)}/${randomUUID()}${ext}`;
    const full = this.resolveKey(key);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, buffer);
    return { key, mimeType, sizeBytes: buffer.length };
  }

  async read(key: string): Promise<Buffer> {
    return readFile(this.resolveKey(key));
  }

  stream(key: string) {
    return createReadStream(this.resolveKey(key));
  }

  async exists(key: string): Promise<boolean> {
    try {
      const s = await stat(this.resolveKey(key));
      return s.isFile();
    } catch {
      return false;
    }
  }

  async remove(key: string): Promise<void> {
    try {
      await unlink(this.resolveKey(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  /**
   * Проверка magic bytes: тип содержимого должен совпадать с заявленным MIME
   * (расширение/Content-Type клиента — не доверяем).
   */
  detectImageMime(buffer: Buffer): string | null {
    if (buffer.length < 12) return null;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
    if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    const header = buffer.subarray(0, 12).toString('ascii');
    if (header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP') return 'image/webp';
    return null;
  }

  detectVideoMime(buffer: Buffer): string | null {
    if (buffer.length < 12) return null;
    const ftyp = buffer.subarray(4, 8).toString('ascii');
    if (ftyp === 'ftyp') {
      const brand = buffer.subarray(8, 12).toString('ascii');
      if (brand.startsWith('qt')) return 'video/quicktime';
      return 'video/mp4';
    }
    return null;
  }

  private resolveKey(key: string): string {
    // Ключи формирует сервер; всё равно защищаемся от выхода за root.
    const safe = normalize(key).replace(/^([/\\])+/, '');
    const full = resolve(join(this.root, safe));
    if (!full.startsWith(this.root + sep) && full !== this.root) {
      throw new Error('Invalid storage key');
    }
    return full;
  }
}

export function extForMime(mime: string): string {
  const map: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'video/mp4': '.mp4',
    'video/quicktime': '.mov',
  };
  return map[mime] ?? extname(mime);
}

