import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit(): Promise<void> {
    // В тестах без БД подключение можно пропустить: SKIP_DB_CONNECT=true.
    if (process.env.SKIP_DB_CONNECT === 'true') {
      this.logger.warn('SKIP_DB_CONNECT=true: Prisma не подключается на старте (тестовый режим)');
      return;
    }
    try {
      await this.$connect();
      this.logger.log('Prisma connected to PostgreSQL');
    } catch (error) {
      // Не падаем на этапе каркаса без БД (health-liveness должен отвечать),
      // но честно пишем ошибку: реальные запросы в этом случае завершатся ошибкой БД.
      this.logger.error(`Prisma connect failed: ${(error as Error).message}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
