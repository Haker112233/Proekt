import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { ChatsModule } from '../chats/chats.module';
import { RealtimeModule } from '../../realtime/realtime.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';

/**
 * MessagesModule (Этап 8): отправка/история/редактирование/удаление сообщений,
 * одноразовые медиа с серверным контролем, статусы прочтения, видимость.
 */
@Module({
  imports: [AuthModule, MediaModule, ChatsModule, RealtimeModule, NotificationsModule],
  controllers: [MessagesController],
  providers: [MessagesService],
  exports: [MessagesService],
})
export class MessagesModule {}
