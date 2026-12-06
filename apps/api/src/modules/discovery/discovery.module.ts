import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { DiscoveryController } from "./discovery.controller";
import { DiscoveryService } from "./discovery.service";

/**
 * DiscoveryModule (Этап 5): лента знакомств, фильтры, balanced-ранжирование,
 * пропуски (7 дней), просмотры, карточка анкеты.
 * Точные координаты не покидают сервер: наружу — только округлённое расстояние.
 */
@Module({
  imports: [AuthModule],
  controllers: [DiscoveryController],
  providers: [DiscoveryService],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}
