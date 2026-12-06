import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './config/env.validation';
import { HealthModule } from './health/health.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuthModule } from './modules/auth/auth.module';
import { CallsModule } from './modules/calls/calls.module';
import { ChatsModule } from './modules/chats/chats.module';
import { DiscoveryModule } from './modules/discovery/discovery.module';
import { FavoritesModule } from './modules/favorites/favorites.module';
import { IntroMessagesModule } from './modules/intro-messages/intro-messages.module';
import { LikesModule } from './modules/likes/likes.module';
import { MediaModule } from './modules/media/media.module';
import { MessagesModule } from './modules/messages/messages.module';
import { StaffModule } from './modules/staff/staff.module';
import { ModerationModule } from './modules/moderation/moderation.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PrivacyModule } from './modules/privacy/privacy.module';
import { ProfileHistoryModule } from './modules/profile-history/profile-history.module';
import { ProfilesModule } from './modules/profiles/profiles.module';
import { UsersModule } from './modules/users/users.module';
import { VerificationModule } from './modules/verification/verification.module';
import { PrismaModule } from './prisma/prisma.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    // Статическая админ-панель (Этап 11): /admin → public/admin/index.html.
    // Все /api* маршруты обслуживает API, статика их не перехватывает.
    ServeStaticModule.forRoot({
      rootPath: join(__dirname, '..', 'public', 'admin'),
      serveRoot: '/admin',
      exclude: ['/api/{*path}', '/ws'],
    }),
    // ConfigModule из ТЗ реализован через @nestjs/config + env.validation.
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
    RedisModule,
    HealthModule,
    RealtimeModule,
    // Доменные модули: границы зафиксированы на Этапе 2, реализация — по этапам 3–11.
    AuthModule,
    UsersModule,
    ProfilesModule,
    MediaModule,
    DiscoveryModule,
    LikesModule,
    IntroMessagesModule,
    FavoritesModule,
    ProfileHistoryModule,
    ChatsModule,
    MessagesModule,
    CallsModule,
    NotificationsModule,
    StaffModule,
    ModerationModule,
    VerificationModule,
    PrivacyModule,
    AdminModule,
  ],
})
export class AppModule {}
