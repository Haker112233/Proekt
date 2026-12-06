# Chats & Messages API (Этап 8)

## Чаты (`/chats`)

| Метод | Путь | Описание |
|---|---|---|
| GET | `/chats?query=&pinned=true` | Список: закреплённые сверху, поиск по имени/предисловию, `unreadCount` по `lastReadAt`. Скрытые/неактивные собеседники исключены. |
| PATCH | `/chats/:id/pin` | `{ pinned }` |
| PATCH | `/chats/:id/mute` | `{ muted }` |
| POST | `/chats/:id/read` | Отметить прочитанным (`lastReadAt`, `lastReadMessageId`). |
| DELETE | `/chats/:id` | Удалить чат у себя (у собеседника остаётся). |
| DELETE | `/chats/:id/history` | Очистить историю у себя (через MessageVisibility). |

## Сообщения

| Метод | Путь | Описание |
|---|---|---|
| POST | `/chats/:chatId/messages` | multipart/JSON: `type` (TEXT/VOICE/VIDEO_CIRCLE/PHOTO/VIDEO), `text` ≤4000, `clientMessageId` (offline queue), `replyToId`, `durationSec` ≤300, `viewOnce`, `file`. |
| GET | `/chats/:chatId/messages?cursor=&limit=` | История (новые последними), скрытые у меня и до `clearedAt` не входят. |
| PATCH | `/messages/:id` | Редактировать своё текстовое сообщение (`editedAt`). |
| DELETE | `/messages/:id` | `{ scope: "me" | "everyone" }`; «у всех» — только автор. |
| PATCH | `/messages/:id/visibility` | `{ visible }` — видимость у меня (MessageVisibility). |
| GET | `/messages/attachments/:id` | Вложение с проверкой участия; `no-store`, `nosniff`. **Одноразовые — ровно один раз, повторно 410.** |
| GET | `/messages/status?chatId=&ids=` | Прочитано ли (по `lastReadAt` собеседника). |

Правила и безопасность:
- Доступ только участникам чата; заблокированный собеседник → 403; чужой чат → 404 (IDOR-тест).
- `@@unique([chatId, clientMessageId])` — offline queue без дублей, гонки перехватываются (5 параллельных → 1 сообщение).
- Тип файла проверяется по сигнатуре (JPEG/PNG/WEBP, OGG/M4A/MP3, MP4/MOV), размер ≤100 МБ.
- Одноразовое медиа контролируется сервером: `viewOnceOpenedAt` ставится только при первом открытии получателем;
  события `MediaAccessEvent` (VIEW_ONCE_OPENED/EXPIRED); срок жизни 24 ч.
- Скриншоты не блокируются и это честно указано в ТЗ/документации (технически невозможно гарантировать).

## WS-события (Этап 9/10 интерфейс)

`message.created/updated/deleted/read`, `chat.typing`, `chat.recording` — события будут транслироваться
WebSocket-шлюзом на этапе realtime; HTTP-контракт уже готов для resync (история/статусы).

## Ограничения

- Длительность медиа принимается от клиента (`durationSec`) с серверным верхним пределом; ffprobe-проверка — инфраструктурный этап.
- Превью видео/фото не генерируются (БуллMQ-очередь превью — инфраструктурный этап).
