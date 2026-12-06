# LoveFace

**«Здесь начинается симпатия.»**

Бесплатное приложение знакомств 18+ (первая версия: Россия, русский язык, первый клиент — iOS).
Никаких подписок, платных лайков и сообщений, рекламы и скрытых анкет. Возможны только добровольные пожертвования без преимуществ.

## Статус проекта

| Этап | Статус |
|---|---|
| 0. Анализ и подготовка | ✅ Выполнен (документация, ER-модель, Prisma-схема, API, план, вопросы) |
| 1. Инфраструктура и репозиторий | ✅ Выполнен (Docker Compose PostgreSQL+PostGIS/Redis, env-шаблон, CI) |
| 2. База данных и backend-каркас | ✅ Выполнен (NestJS-каркас, первая миграция, Swagger, тесты; миграция проверена на чистой БД) |
| 3. Авторизация и регистрация | 🔄 В работе |
| 4–15. Профили → iOS → тестирование → запуск | Поэтапно, автономно, с проверкой каждого этапа |

## Локальный запуск инфраструктуры (Этап 1)

Требуется Docker с Docker Compose v2:

```bash
cp .env.example .env   # локальные значения только для разработки
docker compose -f infrastructure/docker/docker-compose.yml up -d
docker compose -f infrastructure/docker/docker-compose.yml ps  # postgres и redis должны стать healthy
```

Проверка конфига без запуска: `npm run infra:config`.

Текущий этап, сделанное, тесты и ожидаемые решения заказчика: [`PROJECT_STATUS.md`](PROJECT_STATUS.md).
История изменений: [`CHANGELOG.md`](CHANGELOG.md).

## Стек (утверждён ТЗ)

- **iOS:** Swift + SwiftUI (Android позже: Kotlin + Jetpack Compose)
- **Backend:** NestJS + TypeScript, REST `/api/v1` + WebSocket
- **БД:** PostgreSQL + Prisma (миграции обязательны)
- **Realtime/звонки:** LiveKit / WebRTC
- **Инфраструктура:** Docker, Redis + BullMQ, S3-совместимое хранилище, размещение в РФ
- **Админ-панель:** React + TypeScript

## Документация

- [`docs/architecture/REQUIREMENTS_ANALYSIS.md`](docs/architecture/REQUIREMENTS_ANALYSIS.md) — требования, противоречия, зависимости
- [`docs/architecture/ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md) — архитектура модульного монолита
- [`docs/architecture/OPEN_QUESTIONS.md`](docs/architecture/OPEN_QUESTIONS.md) — открытые вопросы Q1–Q12 (решения заказчика)
- [`docs/database/ER_MODEL.md`](docs/database/ER_MODEL.md) — ER-модель базы данных
- [`apps/api/prisma/schema.prisma`](apps/api/prisma/schema.prisma) — проектная Prisma-схема (миграции — Этап 2)
- [`docs/api/API_ENDPOINTS.md`](docs/api/API_ENDPOINTS.md) — перечень API endpoints и WebSocket-событий
- [`docs/planning/DEVELOPMENT_PLAN.md`](docs/planning/DEVELOPMENT_PLAN.md) — план Этапов 0–15 с критериями приёмки
- [`docs/legal/LEGAL_CHECKLIST.md`](docs/legal/LEGAL_CHECKLIST.md) — юридические вопросы для профильного юриста

## Структура репозитория (целевая, по ТЗ)

```
apps/          ios/ (Этап 12), android/ (после iOS), admin-web/, api/
packages/      api-contracts/, shared-types/
infrastructure/ docker/, deployment/, monitoring/
docs/          architecture/, database/, api/, security/, legal/, testing/
.github/workflows/
PROJECT_STATUS.md
CHANGELOG.md
README.md
```

Пустые модули ради структуры не создаются: каждый каталог появляется на своём этапе (см. план).

## Правила разработки

- Работа строго поэтапно: этап не считается готовым без проверки, коммита и записи в `PROJECT_STATUS.md`.
- Секреты — только в переменных окружения; в репозитории секретов нет.
- Провайдеры (SMS, облако, модерация, возраст) не выбираются молча — см. открытые вопросы.
- Соответствие законодательству не заявляется до заключения профильного юриста.
