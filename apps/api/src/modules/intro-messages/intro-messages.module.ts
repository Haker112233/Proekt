import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { MediaModule } from "../media/media.module";
import { LikesModule } from "../likes/likes.module";
import { IntroController } from "./intro.controller";
import { IntroService } from "./intro.service";

/**
 * IntroMessagesModule (Этап 6): одно вступительное на пару, статусы, приём через
 * ответный лайк (мэтч+чат), отклонение/игнор/жалоба, медиа вступления.
 */
@Module({
  imports: [AuthModule, MediaModule, LikesModule],
  controllers: [IntroController],
  providers: [IntroService],
  exports: [IntroService],
})
export class IntroMessagesModule {}
