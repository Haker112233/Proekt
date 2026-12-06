import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from '../app.module';
import { AccountDeletionService } from '../modules/users/account-deletion.service';

/**
 * Cron-задача очистки аккаунтов, у которых истекло 30-дневное окно восстановления.
 * Запуск: `node dist/tasks/purge-deletions.js` (cron, например, ежедневно).
 * В среде без cron автоматической очистки нет — это честно отмечено в документации.
 */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  try {
    const service = app.get(AccountDeletionService);
    const result = await service.purgeDue(200);
    Logger.log(`purge-deletions: ${result.purged} account(s) purged`, 'PurgeDeletions');
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  Logger.error(`purge-deletions failed: ${(error as Error).message}`, undefined, 'PurgeDeletions');
  process.exitCode = 1;
});
