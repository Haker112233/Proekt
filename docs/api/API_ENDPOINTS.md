# LoveFace — перечень API endpoints (Этап 0)

> База: `/api/v1`. Формат: REST + WebSocket. Это проектный перечень Этапа 0; реализация — Этапы 2–11.
> Общие правила для всех эндпоинтов (кроме публичных auth):
> - Авторизация: `Authorization: Bearer <access JWT>` (короткий TTL), refresh — ротация, только хеш в БД.
> - Ответы: единый конверт успеха/ошибки, `request-id`, корректные HTTP-коды, пагинация (`?cursor=` или `?page/limit` — финально на Этапе 2, для ленты рекомендуется cursor).
> - Валидация DTO на входе, rate limiting по маршруту, проверка прав (anti-IDOR) на сервере.
> - Идемпотентность критичных POST: `Idempotency-Key` / `clientMessageId` / `idempotencyKey` вступительного сообщения.
> - В ответах публичных профилей нет: телефона, email, точных координат, чужих медиа без прав.
> - Документирование: Swagger/OpenAPI на Этапе 2 из DTO.

## AuthModule
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `POST /auth/social/:provider` | Вход Apple/Google/VK, создание/поиск идентичности (до телефона — `PENDING_PHONE_LINK`) | Публично |
| `POST /auth/email/register`, `POST /auth/email/login` | Email-регистрация/вход | Публично |
| `POST /auth/phone/request-code` | Запросить SMS-код (лимиты, anti-brute-force) | Публично, rate limit |
| `POST /auth/phone/verify` | Подтвердить телефон, завершить связывание соц. идентичности | По коду |
| `POST /auth/refresh` | Ротация refresh → новая пара токенов | Refresh token |
| `POST /auth/logout` | Отзыв сессии | Авторизован |
| `GET /auth/me` | Текущий пользователь, статус регистрации | Авторизован |
| `GET /auth/registration-progress` / `PUT /auth/registration-progress` | Сохранить/прочитать шаг и черновик регистрации | Авторизован (незавершённый) |
| `POST /auth/registration/complete` | Завершить регистрацию после всех шагов и документов | Авторизован (незавершённый) |
| `POST /auth/documents/accept` | Принятие документа (тип + версия) | Авторизован (незавершённый) |

## UsersModule / PrivacyModule
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `GET /users/me` | Аккаунт и статус | Владелец |
| `POST /users/me/pause` / `POST /users/me/resume` | Пауза/возобновление анкеты | Владелец |
| `POST /users/me/deletion-request` | Запрос удаления (старт 30 дней восстановления) | Владелец |
| `POST /users/me/deletion-request/cancel` | Отмена удаления в окне восстановления | Владелец |
| `GET /users/me/export` | Экспорт персональных данных (процедура — Этап 3/юридическая проверка) | Владелец |
| `GET /users/me/settings` / `PUT /users/me/settings` | Общие настройки | Владелец |
| `GET /users/me/privacy` / `PUT /users/me/privacy` | Видимость, онлайн, вступительные, расстояние | Владелец |
| `POST /users/me/blocks/:profileId` / `DELETE /users/me/blocks/:profileId` | Блокировка/разблокировка | Владелец |

## ProfilesModule (+ медиа)
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `GET /profiles/me` | Своя анкета полностью | Владелец |
| `PUT /profiles/me` | Редактирование полей анкеты | Владелец |
| `GET /profiles/me/preview` | Предпросмотр глазами других | Владелец |
| `GET /profiles/me/completeness` | % заполнения + рекомендации | Владелец |
| `GET /profiles/:id` | Публичная анкета (без ПДн и координат) | Авторизован |
| `POST /profiles/me/photos/upload-url` | Signed URL загрузки фото в S3 | Владелец |
| `POST /profiles/me/photos` | Подтвердить загруженное фото (проверка MIME/содержимого — сервер) | Владелец |
| `PUT /profiles/me/photos/order` | Сортировка drag-and-drop, выбор главного | Владелец |
| `DELETE /profiles/me/photos/:photoId` | Удалить фото | Владелец |
| `POST /profiles/me/videos/upload-url` / `POST /profiles/me/videos` / `DELETE /profiles/me/videos/:id` | Видео профиля (≤300 сек.) | Владелец |
| `GET /profiles/me/media/:kind/:id/access` | Выдача signed download URL после проверки прав и модерации | Права на медиа |
| `GET /reference/interests`, `GET /reference/goals` | Справочники (Q11) | Авторизован |

## DiscoveryModule
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `GET /discovery/feed?cursor=&limit=` | Лента по фильтрам и ранжированию balanced | Авторизован, профиль завершён |
| `GET /discovery/filters` / `PUT /discovery/filters` | Фильтры поиска (сохраняются в `profile_preferences`) | Владелец |
| `POST /discovery/feed/expand-radius` | Осознанное расширение радиуса (с уведомлением; пороги — Q8) | Владелец |
| `GET /discovery/skipped` | Вернуться к пропущенным анкетам | Владелец |
| `POST /discovery/views` | Зафиксировать просмотр (`profile_views`) | Авторизован |

## LikesModule / IntroMessagesModule / Favorites / History
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `POST /likes` | Лайк (`toProfileId`, опционально `intro`) — транзакционно с мэтчем при взаимности | Авторизован |
| `DELETE /likes/:id` | Отмена исходящего лайка (вступительное не удаляется) | Владелец лайка |
| `GET /likes/incoming` | Входящие (с отметкой «Есть сообщение») | Владелец |
| `GET /likes/outgoing` | Исходящие со статусами | Владелец |
| `GET /likes/matches` | Взаимные | Владелец |
| `POST /likes/:id/respond` | Ответить / принять без ответа / отклонить / игнорировать | Получатель |
| `POST /intro-messages` | Создать вступительное вместе с лайком (idempotencyKey, одна на пару) | Авторизован |
| `GET /intro-messages/incoming` | Входящие вступительные | Получатель |
| `POST /favorites/:profileId` / `DELETE /favorites/:profileId` | В избранное / убрать (без уведомления владельцу) | Владелец |
| `GET /favorites?search=&sort=` | Избранное: сетка, поиск, сортировка, скрытие недоступных | Владелец |
| `GET /history/views` | История просмотров | Владелец |

## ChatsModule / MessagesModule
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `GET /chats` | Список чатов (закреплённые сверху, поиск) | Участник |
| `POST /chats/direct` | Открыть/найти прямой чат по мэтчу (идемпотентно по `directKey`) | Участник мэтча |
| `GET /chats/:id/messages?cursor=` | История сообщений (видимость по `message_visibility`) | Участник |
| `POST /chats/:id/messages` | Отправить (с `clientMessageId` — защита от дублей/offline queue) | Участник |
| `PUT /messages/:id` | Редактировать своё сообщение | Автор |
| `DELETE /messages/:id?scope=me\|everyone` | Удалить у себя / у всех | Автор/участник по правилам |
| `POST /chats/:id/pin`, `POST /chats/:id/mute`, `DELETE /chats/:id` | Закрепить / заглушить / удалить чат у себя | Участник |
| `DELETE /chats/:id/everywhere` | Удалить переписку у обоих (подтверждение) | Участник |
| `POST /messages/:id/attachments/upload-url` | Signed upload вложения | Участник |
| `GET /messages/:id/attachments/:attachmentId/access` | Доступ к медиа; одноразовое — сервер «сжигает» после первого открытия и пишет `media_access_events` | Участник с правами |
| `POST /messages/read` | Отметка прочтения | Участник |

## CallsModule
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `GET /chats/:id/call-consent` / `PUT /chats/:id/call-consent` | Статус/согласие на звонки | Участник |
| `POST /calls` | Инициировать звонок (только при обоюдном согласии) → LiveKit JWT с сервера | Участник |
| `POST /calls/:id/accept` / `POST /calls/:id/decline` / `POST /calls/:id/end` / `POST /calls/:id/cancel` | Состояния звонка | Участники звонка |
| `GET /calls/:id/token` | LiveKit-токен (секрет клиенту не выдаётся) | Участник активного звонка |

## NotificationsModule
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `GET /notifications?cursor=` | Внутренний центр уведомлений | Владелец |
| `POST /notifications/:id/read`, `POST /notifications/read-all` | Прочтение | Владелец |
| `GET /notifications/preferences` / `PUT /notifications/preferences` | Типы push, DND | Владелец |
| `POST /devices` / `DELETE /devices/:id` | Регистрация устройства/push-токена, основное устройство | Владелец |

## Moderation / Verification / Support
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `POST /reports` | Жалоба (категория, цель: профиль/сообщение/фото/видео/чат) | Авторизован |
| `POST /appeals` | Апелляция на ограничение | Пользователь |
| `POST /verifications/selfie` | Запрос селфи-верификации (выключено до Q7) | Владелец |
| `GET /verifications/me` | Статус верификации | Владелец |
| `POST /support/tickets` | Обращение в поддержку | Авторизован |

## AdminModule (Staff RBAC: Super Admin/Admin/Moderator/Support/Analyst)
| Метод и путь | Назначение | Доступ |
|---|---|---|
| `POST /admin/auth/login`, `POST /admin/auth/refresh`, `POST /admin/auth/logout` | Сессии staff (отдельные от пользовательских) | Staff |
| `GET /admin/users?search=` / `GET /admin/users/:id` | Поиск и профиль пользователя, статус аккаунта | Admin/Moderator/Support по правам |
| `GET /admin/reports` / `GET /admin/moderation/cases` | Жалобы и очередь модерации | Moderator/Admin |
| `POST /admin/moderation/cases/:id/actions` | Действие: предупреждение/ограничение/блокировка/удаление контента (audit) | Moderator/Admin |
| `GET /admin/appeals` / `POST /admin/appeals/:id/decide` | Апелляции | Admin/Moderator |
| `GET /admin/verifications` / `POST /admin/verifications/:id/decide` | Верификации | Admin/Moderator |
| `GET /admin/stats` | Статистика | Analyst/Admin |
| `GET /admin/remote-config` / `PUT /admin/remote-config/:key` | Системные настройки (audit, версионирование) | Super Admin/Admin |
| `GET /admin/audit-logs` | Журнал действий сотрудников | Super Admin/Admin |
| `GET /admin/monitoring` | Ошибки/нагрузка/расходы (агрегаты провайдеров — Этап 11/15) | Admin/Analyst |

## WebSocket события (Gateway, авторизация сокета обязательна)
- Клиент → сервер: `message.send` (с `clientMessageId`), `chat.typing`, `chat.recording`, `call.incoming/accept/decline/end` (сигналинг звонка), `presence.ping`.
- Сервер → клиент: `message.created`, `message.updated`, `message.deleted`, `message.read`, `chat.typing`, `chat.recording`, `user.presence`, `like.created`, `match.created`, `call.incoming`, `call.status`, `notification.created`.
- Правила: проверка членства в чате при подписке, защита от дублей по idempotency-ключам, resync истории REST после reconnect, presence в Redis.

## Удаление аккаунта (Этап 15)

| Метод | Путь | Назначение |
|---|---|---|
| POST | `/api/v1/account/deletion-request` | запросить удаление (30 дней на восстановление) |
| GET | `/api/v1/account/deletion-request` | статус запроса |
| DELETE | `/api/v1/account/deletion-request` | восстановить в пределах срока |

Детали: `docs/api/ACCOUNT_DELETION_API.md`.

## Блокировки (Этап 15.2)

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/api/v1/blocks` | мой список блокировок |
| POST | `/api/v1/blocks` | заблокировать (`{profileId, reason?}`) |
| DELETE | `/api/v1/blocks/:profileId` | снять блокировку |

Детали: `docs/api/BLOCKS_API.md`.

## Приватность и данные (Этап 15.3)

| Метод | Путь | Назначение |
|---|---|---|
| GET/PATCH | `/api/v1/privacy/settings` | настройки приватности |
| POST | `/api/v1/privacy/export` | экспорт моих данных (JSON) |

Детали: `docs/api/PRIVACY_API.md`.

## Верификация (Этап 15.4)

| Метод | Путь | Роль |
|---|---|---|
| GET | `/api/v1/verification/me` | пользователь |
| POST | `/api/v1/verification/requests` | пользователь (multipart-селфи) |
| DELETE | `/api/v1/verification/requests` | пользователь (отзыв) |
| GET | `/api/v1/admin/verifications` | staff SUPPORT+ |
| GET | `/api/v1/admin/verifications/:id/selfie` | staff MODERATOR+ |
| POST | `/api/v1/admin/verifications/:id/decide` | staff MODERATOR+ |

Детали и ограничения (нет биометрии): `docs/api/VERIFICATION_API.md`.
