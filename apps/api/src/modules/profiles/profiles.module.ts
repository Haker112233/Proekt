import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MediaModule } from '../media/media.module';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { ProfilesController } from './profiles.controller';
import { ProfilesService } from './profiles.service';

/**
 * ProfilesModule (Этап 4): анкета, медиа, публикация.
 * Доступ к данным — только для владельца; чужие анкеты публикуются через Discovery (Этап 5).
 */
@Module({
  imports: [MediaModule, AuthModule],
  controllers: [ProfilesController, MediaController],
  providers: [ProfilesService, MediaService],
  exports: [ProfilesService, MediaService],
})
export class ProfilesModule {}
