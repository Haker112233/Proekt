import { forwardRef, Module } from "@nestjs/common";
import { AuthModule } from "../modules/auth/auth.module";
import { ChatsModule } from "../modules/chats/chats.module";
import { RealtimeGateway } from "./realtime.gateway";
import { RealtimeService } from "./realtime.service";

/** Realtime (Этап 9): Socket.IO-шлюз /ws + шина событий для REST-обработчиков. */
@Module({
  imports: [AuthModule, forwardRef(() => ChatsModule)],
  providers: [RealtimeGateway, RealtimeService],
  exports: [RealtimeService],
})
export class RealtimeModule {}
