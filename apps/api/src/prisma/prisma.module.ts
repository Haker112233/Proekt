import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { CatalogSeedService } from './catalog-seed.service';

@Global()
@Module({
  providers: [PrismaService, CatalogSeedService],
  exports: [PrismaService],
})
export class PrismaModule {}
