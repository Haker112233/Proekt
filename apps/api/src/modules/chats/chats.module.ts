import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RealtimeModule } from '../../realtime/realtime.module';
import { ChatsController } from './chats.controller';
import { ChatsService } from './chats.service';

/**
 * ChatsModule (Этап 8): список чатов, закрепление, mute, прочтение,
 * удаление у себя, очистка истории (MessageVisibility).
 */
@Module({
  imports: [AuthModule, forwardRef(() => RealtimeModule)],
  controllers: [ChatsController],
  providers: [ChatsService],
  exports: [ChatsService],
})
export class ChatsModule {}
