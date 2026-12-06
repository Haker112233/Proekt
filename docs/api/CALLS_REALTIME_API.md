# Calls API и WebSocket-слой (Этап 9)

Базовый префикс: `/api/v1`. Все REST-маршруты требуют `Authorization: Bearer <accessToken>`
и подтверждённый телефон (`RequiresPhoneVerified`). Звонки доступны только в DIRECT-чате (после мэтча),
только участникам чата и **только при согласии обоих**.

## Правила

1. **Согласие обоих.** Каждый участник отдельно даёт/отзывает согласие на звонки в этом чате
   (`CallConsent`). Пока у любого статус не `GRANTED`, `POST /chats/:chatId/calls` → `403 FORBIDDEN`.
2. **Нет участника — нет доступа.** Чужой чат → `404` (не раскрываем существование), блокировка → `403`
   (обещает `ChatsService.assertMember`).
3. **LiveKit — только сервер.** Секрет (`LIVEKIT_API_SECRET`) никогда не покидает сервер. Клиент получает
   short-lived JWT (TTL 10 минут) и URL сервера. Без настроенных ключей честный `503 PROVIDER_NOT_CONFIGURED`,
   а не фиктивный звонок.
4. **Аудит без ПДн.** Переходы звонка пишутся в `AuditLog` (`call.consent_granted`, `call.started`,
   `call.cancelled`, …) без телефонов/почты.

## Согласие

### `POST /chats/:chatId/call-consent`
```json
{ "granted": true }
```
`201` → `{ "status": "GRANTED" | "REVOKED" }`. Повторный вызов — идемпотентный upsert.

### `GET /chats/:chatId/call-consents`
```json
{ "myStatus": "GRANTED", "peerStatus": "GRANTED", "canCall": true, "livekitConfigured": false }
```
`canCall` = оба `GRANTED` **и** LiveKit настроен.

## Звонки

### `POST /chats/:chatId/calls`
```json
{ "type": "AUDIO" } // или "VIDEO"
```
`201`:
```json
{ "callId": "uuid", "status": "REQUESTED", "roomName": "lf-… | null", "token": "jwt | null", "serverUrl": "ws://… | null" }
```
Без `LIVEKIT_*` создаётся сессия `REQUESTED`, но `token=null` и `roomName=null`.

### `POST /calls/:id/accept` — только получатель
`201` → `{ "status": "ACCEPTED", "token": "jwt | null", "serverUrl": "…" }`. Инициатору — `403`.

### `POST /calls/:id/finish`
```json
{ "status": "ENDED", "reason": "hangup" }
```
Допустимые статусы: `REJECTED`, `CANCELLED`, `MISSED`, `ENDED`.
Роли: `REJECTED`/`MISSED` — только получатель, `CANCELLED` — только инициатор, `ENDED` — любой участник.
Завершённый звонок повторно не закрывается (`400 VALIDATION`).

### `GET /calls/:id/token`
Обновление токена по активному звонку (`REQUESTED`/`ACCEPTED`). Иначе `400`; без LiveKit — `503 PROVIDER_NOT_CONFIGURED`.

### `GET /chats/:chatId/calls`
История звонков чата (последние 20, можно `?limit=` до 50): `id`, `type`, `status`, `createdAt`,
`answeredAt`, `endedAt`, `endReason`, `initiatorProfileId`.

## WebSocket

Endpoint: `ws(s)://<host>/ws` (Socket.IO, namespace `/ws`, transports `websocket`/`polling`).

**Авторизация до `connect`** (namespace-миддлвара): `auth.token` (приоритет) или `?token=`.
Невалидный/просроченный токен → событие `auth.error` `{code:'UNAUTHORIZED'}` и отказ в соединении.
Заблокированный/удалённый аккаунт → `ACCOUNT_UNAVAILABLE`.

После подключения сервер присылает `connected { profileId, serverTime }` и подписывает сокет на комнату `user:<profileId>`.

### Клиент → сервер
| Событие | Payload | Ответ (ack) |
|---|---|---|
| `chat.typing` | `{ chatId, eventId? }` | `{ ok: true }` / `{ ok:false, code:'FORBIDDEN' }` / `{ ok:true, duplicate:true }` |
| `chat.recording` | `{ chatId, eventId? }` | то же |
| `ping` | — | `{ pong: "<ISO>" }` |

Членство в чате проверяется на сервере; `eventId` дедуплицируется per-socket (кольцевой буфер 500).

### Сервер → клиент
Все события — конверт `{ event, ts, payload }`.

| Событие | Когда | payload |
|---|---|---|
| `message.created` | новое сообщение в чате | полное представление сообщения |
| `message.updated` | редактирование | сообщение |
| `message.deleted` | удаление для всех | `{ messageId, chatId, scope }` |
| `message.read` | отметка прочтения | `{ chatId, byProfileId, messageId, readAt }` |
| `chat.typing` / `chat.recording` | сигнал собеседника | `{ chatId, fromProfileId, active, ts }` |
| `like.created` | входящий лайк | `{ likeId, fromProfileId, createdAt }` |
| `match.created` | взаимный лайк | `{ matchId, chatId, profileAId, profileBId }` |
| `call.incoming` | старт звонка | `{ callId, chatId, type, fromProfileId, status }` |
| `call.status` | принят/завершён/отменён | `{ callId, status }` |
| `notification.created` | резерв: серверные уведомления (Этап 10 подключит push) | — |

### Resync
Сокет — быстрый канал, не источник истины. После переподключения клиент запрашивает
`GET /chats` и `GET /chats/:chatId/messages?after=…` (REST), а пропущенные события не «досылаются» — история
восстанавливается из БД. Дедупликация исходящих сигналов — по `eventId`.

## Масштабирование
Сейчас шина `RealtimeService` живёт в одном процессе. Для нескольких инстансов требуется
Socket.IO Redis-adapter и REDIS_URL — заложено на Этап 13 (см. `OPEN_QUESTIONS`).

## Ограничения этапа (честно)
- LiveKit-сервер не развёрнут: без `LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`/`LIVEKIT_URL` звонки
  создают сессию, но не выдают токен (`503 PROVIDER_NOT_CONFIGURED`). Это осознанный dev-дефолт (Q10/Q11).
- Нет серверного таймера «пропущенный звонок» по истечении N секунд — статус `MISSED` ставит клиент через `finish`.
- Нет записи звонков, нет транскрипции, нет групповых звонков (только 1:1, ТЗ так и требует).
