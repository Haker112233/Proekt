# Notifications API (Этап 10)

Базовый префикс: `/api/v1/notifications`. Все маршруты требуют `Authorization: Bearer <accessToken>`.

## Главные правила

1. **Push никогда не содержит текста переписки.** В `payload` только идентификаторы (`chatId`, `messageId`,
   `matchId`, `likeId`, `fromProfileId`). Текст, имена и медиа в push не попадают — это проверяется e2e-тестом
   по фактически сформированному payload.
2. **Безопасность не отключается.** События `SECURITY` доставляются всегда: игнорируют DND, mute и выключение
   типа уведомлений. Они же уходят с `highPriority`.
3. **In-app всегда, push — по настройкам.** Внутреннее уведомление создаётся и транслируется по сокету
   (`notification.created`), push отправляется только если тип включён, нет DND и нет mute на чат.
4. **Группировка лайков.** Один пакет `NEW_LIKE` на получателя за сутки (`dedupeKey = like:<profileId>`),
   счётчик увеличивается в `payload.count`.
5. **Push-провайдер без ключей — честный no-op.** APNs/FCM не подключены (Q10). `PUSH_DEV_MODE=true` включает
   dev-драйвер (лог + захват payload в памяти только при `PUSH_DEV_CAPTURE=true`); иначе провайдер возвращает
   `provider: 'none'`, `simulated: false` — никакой имитации доставки.

## Лента

### `GET /notifications?unreadOnly=true&cursor=<ISO>&limit=20`
```json
{
  "items": [
    { "id": "uuid", "type": "NEW_MESSAGE", "payload": { "chatId": "…", "messageId": "…" }, "isRead": false, "createdAt": "…" }
  ],
  "nextCursor": "2026-12-06T10:00:00.000Z | null"
}
```
`limit` ≤ 50, курсор — `createdAt` последнего элемента (по убыванию).

### `GET /notifications/unread-counts`
```json
{ "total": 3, "byType": { "NEW_LIKE": 1, "NEW_MESSAGE": 2 } }
```

### `POST /notifications/:id/read` → `{ "id": "…", "isRead": true }`
Чужое уведомление → `404`.

### `POST /notifications/read-all` → `{ "updated": 2 }`

## Настройки

### `GET /notifications/preferences`
```json
{
  "newLikeEnabled": true, "matchEnabled": true, "newMessageEnabled": true,
  "verificationEnabled": true, "systemEnabled": true,
  "doNotDisturbEnabled": false, "doNotDisturbStart": null, "doNotDisturbEnd": null,
  "timezone": "Europe/Moscow", "securityAlwaysDelivered": true
}
```

### `PATCH /notifications/preferences`
Все поля опциональны. `doNotDisturbStart/End` — строго `HH:MM` (иначе `400`).

DND поддерживает диапазон через полночь (`22:00–08:00`). Расчёт по Москве (UTC+3) — дефолт ТЗ; полный
IANA-таймзонный расчёт — задача production-настроек (см. ограничения).

## Устройства и push-токены

### `POST /notifications/devices`
```json
{ "platform": "IOS_APNS", "deviceIdentifierHash": "<hex 32–128>", "deviceName": "iPhone", "pushToken": "…", "isPrimary": true }
```
`deviceIdentifierHash` — hex-хеш идентификатора устройства (сам идентификатор сервер не хранит).
`isPrimary: true` снимает флаг «основное» с остальных устройств **и** их push-токенов.
Повторная регистрация того же устройства обновляет запись (upsert), повторный токен — оживляет отозванный.

### `GET /notifications/devices`
Список устройств; **сами токены не раскрываются** — только `id`, `isPrimary`, `lastSeenAt`.

### `DELETE /notifications/devices/:id`
Удаляет устройство и отзывает его push-токены (`revokedAt`). Чужое устройство → `404`.

## WebSocket

`notification.created` по namespace `/ws` (см. `CALLS_REALTIME_API.md`):
```json
{ "event": "notification.created", "ts": "…", "payload": { "id": "…", "type": "NEW_LIKE", "payload": { … }, "createdAt": "…" } }
```

## Где создаются уведомления

| Источник | Тип | Группировка | Mute |
|---|---|---|---|
| `POST /likes` (входящий лайк) | `NEW_LIKE` | да (24 ч) | — |
| взаимный лайк | `MATCH` (обоим) | нет | — |
| `POST /chats/:id/messages` | `NEW_MESSAGE` | нет | да, подавляет push |
| ручной/системный вызов `NotificationsService.notify` | `SECURITY`, `SYSTEM`, `VERIFICATION`, `REPORT_DECISION`, `NEW_PEOPLE_NEARBY` | по желанию вызывающего | — |

## Ограничения этапа (честно)

- Реальные APNs/FCM не интегрированы: нет ключей и нет договора с провайдером (Q10). Dev-драйвер только
  логирует факт отправки и используется тестами; production-отправки в текущей сборке нет.
- Нет `silent-update`-канала iOS (требует Apple Developer и entitlements — Этап 12).
- Нет расчёта «приложение открыто → не пушить»: сервер не знает о состоянии приложения, поэтому push идёт
  по настройкам; клиент сам скрывает баннер при активном сокете.
- Полный IANA-таймзонный DND и серверный cron-дайджест «новые рядом» — следующие итерации; сейчас
  `NEW_PEOPLE_NEARBY` создаётся только явным вызовом.
