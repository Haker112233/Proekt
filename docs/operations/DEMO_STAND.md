# LoveFace — демо-стенд (как поднять «работающее приложение» по ссылке)

Демо-стенд — это **тот же backend**, что и в продакшене, но на отдельной демо-базе,
с выдуманными людьми и выключенными внешними сервисами. Веб-клиент `apps/web`
играет роль «телефона» в браузере и ходит в тот же `/api/v1`, что и iOS.

## Состав

| Компонент | Где | Порт |
|---|---|---|
| PostgreSQL (демо-БД `loveface_demo`) | локальный PG | 55432 |
| API (NestJS) | `apps/api` | 3000 |
| Веб-клиент демо | `apps/web` | 8080 |
| Сид демо-данных | `apps/api/scripts/seed-demo.mjs` | — |

## 1. База

Нужен PostgreSQL. PostGIS для демо **не обязателен**: миграция `init` содержит
`CREATE EXTENSION postgis` и `geography`, поэтому на голом PostgreSQL:

1. применить миграции, удалив строки с `CREATE EXTENSION ... postgis` и типом
   `geography` (колонка координат заменяется на обычные `DECIMAL`);
2. создать таблицу локаций вручную — иначе `POST /profiles/me/location` и лента
   по расстоянию вернут 500:

```sql
CREATE TABLE profile_locations (
  id UUID PRIMARY KEY,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "profileId" UUID NOT NULL,
  latitude DECIMAL(9,6) NOT NULL,
  longitude DECIMAL(9,6) NOT NULL,
  "updatedAtLocation" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "profile_locations_profileId_key" ON profile_locations("profileId");
ALTER TABLE profile_locations ADD CONSTRAINT "profile_locations_profileId_fkey"
  FOREIGN KEY ("profileId") REFERENCES profiles(id) ON DELETE CASCADE ON UPDATE CASCADE;
```

3. отметить миграции применёнными: `npx prisma migrate resolve --applied <name>`
   для каждой из уже выполненных, затем `npx prisma migrate status` → «up to date».

> В продакшене используется образ `postgis/postgis` (Q6) и всё применяется штатно,
> без ручных таблиц — этот раздел только про урезанную демо-среду.

## 2. API

```bash
cd apps/api
npm ci && npm run build
DATABASE_URL='postgresql://user:pass@localhost:55432/loveface_demo?schema=public' \
MEDIA_LOCAL_DIR=$PWD/.media-demo \
DEV_EXPOSE_SMS_CODE=true \
JWT_ACCESS_SECRET='demo_access_secret_1234567890' \
JWT_REFRESH_SECRET='demo_refresh_secret_1234567890' \
API_PORT=3000 node dist/main.js
```

- `DEV_EXPOSE_SMS_CODE=true` — dev-адаптер SMS возвращает код в ответе (для сида
  и ручных проверок). **Никогда не включать в проде.**
- `MEDIA_LOCAL_DIR` — локальное файловое хранилище вместо S3 (dev-драйвер).
- Справочники интересов/целей сидятся на старте; отключается `CATALOG_SEED_ON_START=false`.
- Swagger: `http://localhost:3000/api/docs`.

## 3. Демо-данные

```bash
cd apps/api
API_URL=http://localhost:3000 AVATARS_DIR=/path/to/portraits node scripts/seed-demo.mjs
```

Скрипт идемпотентен: повторный запуск входит существующими аккаунтами (SMS-кулдаун
не мешает), не плодит лайки/сообщения (детерминированные `clientMessageId`) и
очищает историю просмотров демо-аккаунта, чтобы лента снова была полной.

Создаёт:
- 8 анкет (4 девушки, 4 парня, Москва/Химки, 24–34 года) с фото и интересами;
- 4 мэтча с перепиской между ними;
- демо-аккаунт **`demo@loveface.test` / `DemoPass123!`** (мужской, Москва):
  3 входящих симпатии (Анна, Ольга, Екатерина), 2 взаимных мэтча с чатами
  (Анна, Ольга), 6 непрочитанных уведомлений.

Все остальные демо-пользователи — `demo1..8@loveface.test` с тем же паролем,
телефоны `+79990001001…+79990001008`.

## 4. Веб-клиент

```bash
cd apps/web
PORT=8080 API_TARGET=http://127.0.0.1:3000 node server.mjs
```

Открыть `http://localhost:8080`. Внешняя ссылка (LIVE PREVIEW) отдаётся платформой
при запуске через `start_process` (порт 8080 → `https://{port}-{sandbox}.e2b.app`).

Что проверить в демо:

1. вход демо-кнопкой;
2. лента: фото-карусель, лайк/пропуск/избранное; «Ответить ♥» на Ольге/Анне в
   «Симпатиях» открывает чат;
3. чаты: отправка сообщения, счётчик непрочитанных;
4. профиль: редактирование анкеты (имя/город/интересы), приватность
   (онлайн/расстояние/скрытие), верификация (селфи → заявка), экспорт JSON;
5. уведомления и меню (избранное, история просмотров, документы, Swagger).

## Ограничения демо (честно)

- Настоящих SMS, push, видеозвонков и платежей нет: prod-провайдеры без ключей
  отвечают 503, SMS — только dev-лог с кодом.
- Верификация ручная: заявка с селфи уходит в очередь модератора, автосравнения
  лиц нет (политика `biometricMatching: false`).
- Лента исключает просмотренные карточки — после нескольких запросов анкеты
  «заканчиваются». Это продуктовое поведение; вернуть — «Показать ещё»/повторный
  сид (он чистит историю демо).
- Демо-база одноразовая: `DROP DATABASE loveface_demo` + повторный сид — чистый стенд.
