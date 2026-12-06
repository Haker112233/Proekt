import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { seedCatalogs } from './catalog-seed';

/**
 * Идемпотентно заполняет справочники (интересы/цели) при старте приложения.
 * Без них анкету с интересами сохранить нельзя — чистый деплой иначе падал бы на VALIDATION.
 * Отключается переменной CATALOG_SEED_ON_START=false.
 */
@Injectable()
export class CatalogSeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CatalogSeedService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    if ((process.env.CATALOG_SEED_ON_START ?? 'true') === 'false') return;
    try {
      const result = await seedCatalogs(this.prisma);
      this.logger.log(`Catalogs ready: ${result.interests} interests, ${result.goals} goals`);
    } catch (error) {
      // Не роняем приложение: справочники могут быть засеяны вручную.
      this.logger.warn(`Catalog seed skipped: ${(error as Error).message}`);
    }
  }
}
