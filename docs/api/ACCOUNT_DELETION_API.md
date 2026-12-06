# Удаление аккаунта и восстановление

Дата: 2026-12-06 (Этап 15). Требование App Store: удаление аккаунта из приложения + право субъекта ПДн.

## Модель

`DeletionRequest` со статусами `WAITING_RECOVERY → PURGED` либо `RESTORED/CANCELLED`.
Окно восстановления — **30 дней** (`DELETION_GRACE_DAYS`).

При запросе сразу:

- `User.status = PENDING_DELETION`;
- все сессии отзываются (`UserSession.revokedAt`) — текущий access-токен перестаёт работать (401);
- профиль снимается с публикации (`Profile.isPaused = true`);
- создаётся `DeletionRequest(status=WAITING_RECOVERY, restoreDeadlineAt=now+30d)`.

После срока cron-задача `node dist/tasks/purge-deletions.js` (ежедневно) вызывает `purgeDue()`:

- `DeletionRequest.status = PURGED, purgedAt`;
- `User.status = DELETED`, `email = deleted-<uuid>@invalid.local`, `phoneNormalized/phoneHash = null`, `deletedAt`;
- профиль обезличен (`displayName = 'Удалённый профиль'`, bio null, completeness 0);
- сессии отозваны.

## Эндпоинты (Bearer)

| Метод | Путь | Auth | Ответ |
|---|---|---|---|
| POST | `/api/v1/account/deletion-request` | Bearer | `201` `{requestId, status, requestedAt, restoreDeadlineAt, graceDays, recoveryToken}` |
| GET | `/api/v1/account/deletion-request` | Bearer | `{pending, requestId?, status?, requestedAt?, restoreDeadlineAt?, graceDays}` |
| DELETE | `/api/v1/account/deletion-request` | Bearer | `{restored: true}` — отмена, пока сессия жива |
| POST | `/api/v1/account/deletion-request/recover` | **публичный** | `{restored: true}` по `{token}` |
| POST | `/api/v1/account/deletion-request/recover/password` | **публичный** | `{restored: true}` по `{email, password}` |

Тело POST: `{ "reason"?: string (≤500) }`. Частота: 5 запросов/час на пользователя; восстановление — 10/час.

Ошибки:

- `401 ACCOUNT_PENDING_DELETION` — вход/refresh при аккаунте в `PENDING_DELETION`
  (восстановление только через публичные маршруты выше);
- `409 DELETION_WINDOW_EXPIRED` — срок восстановления истёк;
- `404 NOT_FOUND` — активного запроса нет / токен относится к уже восстановленному запросу;
- `401 TOKEN_INVALID` — токен восстановления истёк или подделан.

## Восстановление после отзыва сессий (реализовано)

После запроса **все сессии отзываются**, access/refresh перестают работать, вход по паролю и SMS
блокируется (`ACCOUNT_PENDING_DELETION`) — иначе удаление не было бы удалением.

Способ восстановления до истечения 30 дней:

1. **По токену** — в ответе на запрос возвращается `recoveryToken` (JWT HS256, отдельный секрет
   `DELETION_RECOVERY_SECRET`, срок жизни = остаток окна). Клиент вызывает публичный
   `POST /account/deletion-request/recover` с `{token}`.
2. **По паролю** — если токен утерян: публичный `/recover/password` с `{email, password}`;
   пароль проверяется тем же bcrypt-сервисом, что и вход.
3. Поддержка (ручной канал) для аккаунтов без пароля — через SMS-код на подтверждённый телефон;
   автоматизированный маршрут по SMS не реализован.

iOS: после запроса экран предлагает «Восстановить аккаунт» (по токену) или «Выйти из приложения».

## Очистка медиа

При очистке после срока файлы профиля (фото/видео) и вложения исходящих сообщений удаляются
из хранилища (`MediaStorageService.remove`), затем аккаунт обезличивается. Проверено e2e: файл
физически отсутствует после `purgeDue()`.

## Ограничения

- Без cron автоматической очистки не происходит; в e2e просрочка и `purgeDue()` проверены вручную.
- Медиа-файлы при очистке не удаляются с диска (запись в БД обезличивается; удаление файлов — задача
  воркера очистки медиа на Этапе 15/16).
- Сроки хранения журналов/аудита определяются юридическим решением (Q5).
