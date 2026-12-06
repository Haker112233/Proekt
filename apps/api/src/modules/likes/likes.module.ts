import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { LikesController } from './likes.controller';
import { LikesService } from './likes.service';

/**
 * LikesModule (Этап 6): лайки, отмена/отклонение, вкладки incoming/outgoing/mutual,
 * мэтчи и DIRECT-чаты (создаются в транзакции, directKey уникален).
 */
@Module({
  imports: [AuthModule],
  controllers: [LikesController],
  providers: [LikesService],
  exports: [LikesService],
})
export class LikesModule {}
