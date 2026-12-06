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

| Метод | Путь | Ответ |
|---|---|---|
| POST | `/api/v1/account/deletion-request` | `201` `{requestId, status: "WAITING_RECOVERY", requestedAt, restoreDeadlineAt, graceDays: 30}` |
| GET | `/api/v1/account/deletion-request` | `{pending: boolean, requestId?, status?, requestedAt?, restoreDeadlineAt?, graceDays}` |
| DELETE | `/api/v1/account/deletion-request` | `{restored: true}` — в пределах срока |

Тело POST: `{ "reason"?: string (≤500) }`. Частота: 5 запросов/час на пользователя.

Ошибки:

- `409 DELETION_WINDOW_EXPIRED` — срок восстановления истёк;
- `404 NOT_FOUND` — активного запроса нет;
- после запроса любые запросы со старым токеном — `401`.

## Восстановление после отзыва сессий

Аккаунт в `PENDING_DELETION` не может войти по паролю/SMS (статус не ACTIVE).
Восстановление в продукте предполагается через поддерживаемую ссылку/экран, подтверждающий владение
телефоном; в текущей реализации отмена доступна по действительному токену (до отзыва), а для
полного цикла реализован сервисный метод `cancel()` (проверен e2e через прямой вызов).
⚠️ Экрана восстановления в iOS пока нет — задача для следующего этапа клиента.

## Ограничения

- Без cron автоматической очистки не происходит; в e2e просрочка и `purgeDue()` проверены вручную.
- Медиа-файлы при очистке не удаляются с диска (запись в БД обезличивается; удаление файлов — задача
  воркера очистки медиа на Этапе 15/16).
- Сроки хранения журналов/аудита определяются юридическим решением (Q5).
