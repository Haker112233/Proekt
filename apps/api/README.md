# LoveFace API

NestJS (модульный монолит) + PostgreSQL/Prisma. База API: `/api/v1`, Swagger: `/api/docs`.

## Запуск (локально)

```bash
# из корня репозитория
cp .env.example .env
docker compose -f infrastructure/docker/docker-compose.yml up -d   # PostgreSQL+PostGIS, Redis

cd apps/api
npm install        # из корня workspace также подойдёт: npm install в корне
npx prisma migrate deploy
npm run build
npm start          # http://localhost:3000/api/v1/health
```

## Проверки

```bash
npm run build
npm test           # unit
npm run test:e2e   # smoke без БД (SKIP_DB_CONNECT=true)
npx prisma validate
```

## Статус модулей (Этап 2)

Каркас: `PrismaModule`, `RedisModule` (ленивый, без `REDIS_URL` — null), `HealthModule` (реальный),
единые фильтр ошибок и интерсептор ответов, валидация env, Swagger.
Доменные модули (`src/modules/*`) на Этапе 2 — только границы; реализация по этапам:
Auth/Users — Этап 3, Profiles/Privacy/Verification — Этап 4, Discovery — Этап 5, Likes/Intro — Этап 6,
Favorites/History — Этап 7, Chats/Messages — Этап 8, Calls — Этап 9, Notifications — Этап 10,
Moderation/Admin — Этап 11. Пустой модуль не является готовой функцией.

## Миграции

Первая миграция сгенерирована `prisma migrate diff` и дополнена raw SQL:
PostGIS-расширение, частичный уникальный индекс активных лайков, чек-ограничения
(канонический порядок мэтча, лимиты длительности ≤300 c, completeness 0–100) и триггер лимита фото ≤10.
