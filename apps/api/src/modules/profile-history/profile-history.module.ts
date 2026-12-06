import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ProfileHistoryController } from './profile-history.controller';
import { ProfileHistoryService } from './profile-history.service';

/**
 * ProfileHistoryModule (Этап 7): отдельная страница истории просмотров.
 */
@Module({
  imports: [AuthModule],
  controllers: [ProfileHistoryController],
  providers: [ProfileHistoryService],
})
export class ProfileHistoryModule {}
