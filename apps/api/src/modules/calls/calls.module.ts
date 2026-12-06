import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ChatsModule } from "../chats/chats.module";
import { RealtimeModule } from "../../realtime/realtime.module";
import { CallsController } from "./calls.controller";
import { CallsService } from "./calls.service";
import { LiveKitService } from "./livekit.service";

/**
 * CallsModule (Этап 9): согласие обоих, сессии звонков, LiveKit-токены только с сервера.
 * Без настроенного LiveKit звонок честно не выдаёт токен (PROVIDER_NOT_CONFIGURED).
 */
@Module({
  imports: [AuthModule, ChatsModule, RealtimeModule],
  controllers: [CallsController],
  providers: [CallsService, LiveKitService],
  exports: [CallsService],
})
export class CallsModule {}
