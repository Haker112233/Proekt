import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { FavoritesController } from "./favorites.controller";
import { FavoritesService } from "./favorites.service";

/**
 * FavoritesModule (Этап 7): избранное без уведомлений и без лайка.
 * Сетка 2×2 — клиентская сетка, сервер отдаёт страницы с поиском/сортировкой.
 */
@Module({
  imports: [AuthModule],
  controllers: [FavoritesController],
  providers: [FavoritesService],
})
export class FavoritesModule {}
