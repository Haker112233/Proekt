# Changelog

Формат: `## [Этап N] — дата`, изменения по категориям. Даты — по локальному времени заказчика на момент коммита.

## [Этап 2] — 2026-12-06
### Добавлено
- Каркас NestJS API в `apps/api`: `main.ts` (префикс `/api/v1`, ValidationPipe, Swagger `/api/docs`), единый формат ошибок/ответов, валидация env.
- `PrismaModule`/`PrismaService`, ленивый `RedisModule`, реальный `HealthModule` (`/health`, `/health/ready`).
- Границы всех доменных модулей ТЗ (реализация — Этапы 3–11, пустые модули не выдаются за готовые).
- Первая Prisma-миграция, сгенерированная `prisma migrate diff`, + raw SQL: расширение PostGIS, частичный уникальный индекс активных лайков, чек-ограничения (мэтч A<B, длительность ≤300 c, completeness), триггер «не более 10 фото».
- Unit-тесты утилит хеширования/телефона и e2e-smoke health без БД.
### Проверено
- `nest build`, unit и e2e тесты — зелёные.
- Миграция на чистой embedded-PostgreSQL: вариант без PostGIS применился полностью (48 таблиц); поведенческие тесты: дубль активного лайка отклонён частичным индексом, повторный лайк после отмены разрешён, 11-е фото отклонено триггером. Полный вариант с PostGIS требует PostGIS-образа (Docker/CI).

## [Этап 1] — 2026-12-06
### Добавлено
- Docker Compose для локального окружения: PostgreSQL+PostGIS и Redis, healthcheck-и, именованные volume (`infrastructure/docker/docker-compose.yml`).
- `.env.example` — все переменные окружения для локальной разработки без секретов.
- Корневой `package.json` (npm workspaces, Node ≥20).
- CI-конфиг (compose config + Prisma validate) подготовлен в `docs/ci/github-actions-ci.yml.txt`; активация в `.github/workflows/` ожидает scope `workflow` у токена.
### Решения (автономно, по поручению заказчика «делай сам без подтверждения»)
- Q6 для локальной разработки: PostGIS-образ; production-провайдер уточняется отдельно.
- SMS: dev-адаптер с логом только в dev (не production-интеграция).

## [Этап 0] — 2026-12-06
### Добавлено
- Анализ требований: функциональные/нефункциональные требования, противоречия и недостающие зависимости (`docs/architecture/REQUIREMENTS_ANALYSIS.md`).
- Архитектура модульного монолита, модули NestJS, realtime, медиа, звонки, уведомления, модерация, безопасность (`docs/architecture/ARCHITECTURE.md`).
- ER-модель базы данных: 48 моделей, уникальности, индексы, транзакционные правила (`docs/database/ER_MODEL.md`).
- Проектная Prisma-схема PostgreSQL (`apps/api/prisma/schema.prisma`), проверена `prisma validate`.
- Перечень REST API endpoints по модулям и WebSocket-события (`docs/api/API_ENDPOINTS.md`).
- План разработки Этапов 0–15 с зависимостями и критериями приёмки (`docs/planning/DEVELOPMENT_PLAN.md`).
- Открытые вопросы Q1–Q12 со сравнительными таблицами (`docs/architecture/OPEN_QUESTIONS.md`).
- Юридический чек-лист для профильного юриста (`docs/legal/LEGAL_CHECKLIST.md`).
- `PROJECT_STATUS.md` — статус и журнал сессий.
- `.gitignore` (секреты, `node_modules`, сборки, `.env`).

### Изменено
- `README.md` — описание проекта, этапов и структуры.

## [Подготовка] — 2026-12-06
### Добавлено
- Начальный `README.md`, подключение репозитория к работе агента, проверка push.
