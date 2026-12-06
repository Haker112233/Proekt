# LoveFace — ER-модель базы данных (Этап 0)

> Источник истины для схемы: `apps/api/prisma/schema.prisma`.
> PostgreSQL, таблицы в snake_case (`@@map`). Миграции — Этап 2 (здесь только проектная модель).
> Все связи — внешние ключи; каскадные удаления заданы осознанно по смыслу (см. §4).

## 1. Группы сущностей

| Группа | Сущности |
|---|---|
| Идентичность | `users`, `auth_identities`, `user_sessions`, `user_devices`, `phone_verifications`, `registration_progress`, `document_acceptances` |
| Настройки | `user_settings`, `user_privacy_settings`, `notification_preferences`, `push_tokens` |
| Профили | `profiles`, `profile_locations`, `profile_photos`, `profile_videos`, `interests`, `profile_interests`, `goals`, `profile_goals`, `profile_preferences`, `profile_preference_goals`, `profile_preference_interests` |
| Активность | `profile_views`, `likes`, `intro_messages`, `matches`, `favorites`, `blocks` |
| Общение | `chats`, `chat_members`, `messages`, `message_attachments`, `message_visibility`, `media_access_events`, `call_consents`, `call_sessions` |
| Уведомления | `notifications` |
| Модерация и верификация | `reports`, `moderation_cases`, `moderation_actions`, `appeals`, `verification_requests` |
| Системные | `staff_users`, `staff_sessions`, `audit_logs`, `remote_config`, `deletion_requests`, `support_tickets` |

## 2. Ключевые связи (текстовая ER-диаграмма)

```
users ──1:1── user_settings / user_privacy_settings / notification_preferences / registration_progress
users ──1:N── auth_identities (Apple/Google/VK/Email/Phone; до подтверждения телефона: PENDING_PHONE_LINK)
users ──1:N── user_sessions (refresh только хеш), user_devices, push_tokens
users ──1:1── profiles ──1:1── profile_locations (ТОЧНЫЕ координаты, ограниченный доступ, не в публичный API)
profiles ──1:N── profile_photos (≤10, флаг is_main, sort_order), profile_videos (≤300 c)
profiles ──M:N── interests (profile_interests), goals (profile_goals)
profiles ──1:1── profile_preferences ──M:N── goals/interests (кого искать)
profiles ──1:N── profile_views (viewer→viewed), likes (from→to), intro_messages (from→to)
profiles ──M:N── favorites (owner→favorite), blocks (blocker→blocked), matches (canonical A<B)
profiles ──1:N── chat_members ──N:1── chats ──1:N── messages ──1:N── message_attachments
messages ──1:N── message_visibility (на пользователя: висит/скрыто — «удалить у себя/у обоих»)
message_attachments ──1:N── media_access_events (одноразовые медиа: факт открытия пишет сервер)
chats ──1:N── call_consents (на пару участников), call_sessions
users ──1:N── notifications, reports (reporter), verification_requests, deletion_requests, support_tickets
reports ──1:1── moderation_cases ──1:N── moderation_actions, appeals
staff_users ──1:N── staff_sessions, audit_logs, moderation_actions (actor)
```

## 3. Уникальности, индексы, транзакции (критичные правила ТЗ)

| Правило | Реализация |
|---|---|
| Одно вступительное сообщение на пару отправитель→получатель навсегда | `@@unique([fromProfileId, toProfileId])` в `intro_messages` + `@@unique([fromProfileId, idempotencyKey])`; запись не удаляется при отмене лайка |
| Повторный лайк после отмены разрешён, параллельные активные запрещены | **Частичный** уникальный индекс raw SQL: `... WHERE status='ACTIVE'` (миграция Этапа 2; в Prisma — комментарий, не `@@unique`) |
| Мэтч создаётся один раз, идемпотентно | Каноническая пара `profileAId < profileBId` + `@@unique([profileAId, profileBId])`, создание в транзакции при ответном лайке |
| Чаты 1-на-1 без дублей | `chats.direct_key` unique (отсортированная пара id профилей) для `kind=DIRECT` |
| Сообщения без дублей при offline-retry | `@@unique([chatId, clientMessageId])` |
| Избранное/блокировки/интересы без дублей | Парные `@@unique` |
| Телефон один на аккаунт | `phone_normalized` unique (нормализованный E.164), поиск по `phone_hash` |
| Refresh-токены не хранятся открыто | Только `refresh_token_hash`, ротация + `revoked_at` |
| Лента: быстрый поиск по полу/возрасту/городу/активности | Индексы на `profiles(gender, city_normalized, last_active_at)`, `users(birth_date)` |
| Просмотры за 7 дней, история | Индекс `(viewer_profile_id, viewed_at DESC)`, `(viewed_profile_id, viewed_at DESC)` |

Ограничения, которые проверяет приложение/БД-триггеры (фиксируем на Этапе 2): фото ≤10 на профиль; видео/голосовые ≤300 сек.; возраст ≥18 на момент регистрации; `profileAId < profileBId` в matches; даты DND.

## 4. Удаление данных

- **Удаление аккаунта**: статус → `PENDING_DELETION` на 30 дней (восстановление возможно) → по истечении `deletion_requests` переводит в очистку: каскады по связям user/profile, медиа в S3 удаляются отдельной фоновой задачей (BullMQ), факт — в audit.
- **Удаление чата у себя**: `chat_members.deleted_at` / `message_visibility.is_visible=false` на пользователя.
- **Удаление у обоих**: невидимость для всех участников + фоновая очистка содержимого по политике хранения (Q5).
- **Отмена лайка**: статус `CANCELLED`, запись сохраняется (история и защита от обхода вступительного).

## 5. PostGIS (Q6)

В схеме: `profile_locations.latitude/longitude` (Decimal) + опциональное поле `location Unsupported("geography(Point,4326)")`.
Итоговый выбор (PostGIS или геоячейки) — до миграций Этапа 2. Точные координаты не отдаются публичным API и не пишутся в обычные логи.

## 6. Что не является отдельной сущностью (осознанно)

- Онлайн-статус — Redis presence (TTL), не БД.
- Расстояние между пользователями — вычисляет сервер при выдаче ленты, не хранится.
- Знак зодиака — вычисляется из даты рождения (кеш-поле в профиле допустимо на Этапе 4).
- Счётчики вкладок — считаются из `notifications.is_read` и лайков, денормализация — только при нагрузке.
