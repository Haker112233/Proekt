# Модерация и админ-панель (Этап 11)

## Что входит

1. **Жалобы пользователей** — `POST /reports`, `GET /reports/mine`, `POST /moderation/cases/:id/appeals`.
2. **Очередь модерации** и решения сотрудников — `/admin/moderation/*`.
3. **RBAC персонала** — отдельные `StaffUser`, роли `SUPPORT → ANALYST → MODERATOR → ADMIN → SUPER_ADMIN`, guard по иерархии.
4. **Аудит** — каждое решение и изменение конфигурации пишется в `AuditLog` (без ПДн).
5. **Админ-панель** — статический React-less (vanilla) SPA по адресу `/admin`, работает поверх тех же API.
6. **Remote config** — параметры с версионированием и публичной безопасной выдачей клиентам.
7. **Мониторинг** — базовая сводка здоровья сервиса без внешних систем.

## Пользовательские маршруты

### `POST /api/v1/reports`
```json
{ "targetType": "PROFILE", "targetId": "<uuid>", "category": "SPAM", "description": "..." }
```
`targetType`: `PROFILE | MESSAGE | PHOTO | VIDEO | CHAT`. Категории: `FRAUD, INSULTS_THREATS, SPAM,
FAKE_ACCOUNT, INAPPROPRIATE_MEDIA, IMPERSONATION, MINOR, HARASSMENT, OTHER`.

Правила:
- нельзя пожаловаться на себя (`400`);
- на несуществующую цель — `404`;
- на сообщение — только участник чата (иначе `404`);
- одна активная жалоба пользователя на одну цель: повтор возвращает `{ duplicate: true }` (не спамим очередью);
- жалоба создаёт `ModerationCase`, приоритет — по категории (`MINOR=100`, `HARASSMENT/INSULTS=70`, `FRAUD/IMPERSONATION=60`, `INAPPROPRIATE_MEDIA=50`, `SPAM=20`, прочее `10`).

**AI-триаж не имитируется (Q3):** адаптера нет, `aiRiskScore` остаётся `null`, приоритет ставится правилами.

### `GET /api/v1/reports/mine`
Список своих жалоб: `id, targetType, targetId, category, status, createdAt, resolvedAt`.

### `POST /api/v1/moderation/cases/:caseId/appeals`
```json
{ "text": "Прошу пересмотреть решение" }
```
Апелляция возможна только после решения по обращению (иначе `400`).

## Управление персоналом

### Первый сотрудник
`POST /api/v1/admin/staff/bootstrap` `{ email, password }` — работает **только пока нет ни одного сотрудника**,
создаёт `SUPER_ADMIN` и пишет в аудит `staff.bootstrap_super_admin`. Повторный вызов → `403`.

### Вход
`POST /api/v1/admin/staff/login` `{ email, password }`.
- Без MFA: `{ accessToken, role }` (TTL 8 ч, `aud: "staff"` в JWT).
- С MFA: `{ mfaRequired: true, challengeToken }` → `POST /admin/staff/mfa/request` (только dev: `STAFF_MFA_DEV=true`)
  возвращает `devCode` → `POST /admin/staff/mfa/verify` `{ challengeToken, code }` → `accessToken`.

### Сотрудники (SUPER_ADMIN)
`POST /admin/staff`, `GET /admin/staff`, `PATCH /admin/staff/:id/active`, `GET /admin/staff/me`.

Отключение сотрудника (`isActive=false`) немедленно отзывает его сессии. Нельзя отключить самого себя.

## Очередь и решения

Все маршруты требуют токен персонала (`StaffAuthGuard`), пользовательский токен — `401`.

| Метод | Маршрут | Мин. роль |
|---|---|---|
| GET | `/admin/moderation/queue?status=&cursor=&limit=` | SUPPORT |
| GET | `/admin/moderation/cases/:id` | SUPPORT |
| POST | `/admin/moderation/cases/:id/assign` | MODERATOR |
| POST | `/admin/moderation/cases/:id/decide` | MODERATOR (BLOCK / CONTENT_REMOVAL — только ADMIN) |
| GET | `/admin/moderation/appeals?status=` | SUPPORT |
| POST | `/admin/moderation/appeals/:id/decide` | ADMIN |
| GET | `/admin/moderation/stats` | ANALYST |
| GET | `/admin/moderation/audit-log` | ANALYST |

### Решение по обращению
```json
{ "action": "WARNING", "reason": "...", "restrictionDays": 3 }
```
`action`: `WARNING | TEMPORARY_RESTRICTION | BLOCK | CONTENT_REMOVAL | NO_ACTION`.

Эффекты:
- `BLOCK` (PROFILE) — `User.status = BLOCKED`, все сессии отзываются, пользователь уведомляется (`REPORT_DECISION`,
  приоритетное уведомление);
- `TEMPORARY_RESTRICTION` — требует `restrictionDays` или `expiresAt`, ставит профиль на паузу;
- `CONTENT_REMOVAL` (PHOTO/VIDEO) — `moderationStatus = REJECTED`; (MESSAGE) — удаляется для всех;
- `NO_ACTION` — жалоба закрывается как `DISMISSED`.

Каждое решение: запись `ModerationAction` + `AuditLog` со `staffUserId`.

### Апелляция
`POST /admin/moderation/appeals/:id/decide` `{ "approve": true }`.
Одобрение снимает блокировку и паузу профиля. Решают только ADMIN / SUPER_ADMIN.

## Админ-панель (`/admin`)

Статическая страница (vanilla JS, без сборки) — поднимается тем же Nest-сервером (`ServeStaticModule`),
поэтому в браузере не нужен отдельный dev-server. Вкладки: **Сводка, Жалобы, Апелляции, Пользователи,
Remote config, Мониторинг, Аудит**.

Токен хранится в `sessionStorage` (не в localStorage). Пользовательские токены в панель не подходят.
Доступа к `/api/*` статика не перехватывает (exclude `/api/{*path}`, `/ws`).

## Remote config

| Метод | Маршрут | Роль |
|---|---|---|
| GET | `/admin/remote-config` | ADMIN |
| PUT | `/admin/remote-config/:key` `{ value, description? }` | ADMIN |
| DELETE | `/admin/remote-config/:key` | ADMIN |
| GET | `/api/v1/config` (публичный, без auth) | — |

- Каждый PUT инкрементирует `version` и фиксирует автора (`updatedByStaffId` + аудит).
- Ключи `internal.*` **не выдаются** публичным `/config`.
- Удаление — soft-аудит (запись `remote_config.deleted`).

## Статистика и мониторинг

- `GET /admin/overview` — пользователи (всего, активны 7 дней, анкеты 100%), прирост за сутки/неделю,
  активность 24 ч (сообщения, лайки, мэтчи), состояние модерации.
- `GET /admin/monitoring` — `status`, латентность БД, uptime, память, активные сессии, онлайн 15 мин, алерты 24 ч.
- `GET /admin/users?q=` — поиск по e-mail / телефону / имени. **E-mail и телефон маскируются**
  (`ab***@domain`, `***1234`); полностью значения не отдаются списком.

## Ограничения (честно)

- **AI-триаж** отсутствует — приоритет только по правилам (Q3, юридические/договорные вопросы).
- **MFA** — dev-режим с кодом в ответе/логе; production требует TOTP или WebAuthn (`mfaEnabled` в схеме есть,
  реальный провайдер не подключён — Q10).
- Полные e-mail/телефон для сотрудника не выдаются (только маска). Отдельный аудируемый «раскрыть ПДн»
  маршрут не реализован — нужен юридический регламент (152-ФЗ, Q5).
- Реактивная админка — один файл без сборки; при росте функционала планируется выделить в полноценный React-бандл.
- Мониторинг — базовый (без APM/метрик Prometheus). Внешние системы подключаются на этапе инфраструктуры продакшена.
