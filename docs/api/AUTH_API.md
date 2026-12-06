# Auth API (Этап 3)

Базовый префикс: `/api/v1`. Формат ответов — единый: `{ success, requestId, data }` или `{ success, requestId, error: { code, message } }`.
Все маршруты закрыты `JwtAuthGuard` по умолчанию, кроме помеченных `@Public()`.

## Регистрация

| Метод | Путь | Описание |
|---|---|---|
| POST | `/auth/phone/request-code` | Отправить SMS-код: `{ phone, purpose: REGISTRATION \| PHONE_LINKING \| LOGIN }`. В dev (SMS-адаптер `dev-log`) при `DEV_EXPOSE_SMS_CODE=true` в ответе есть `devCode` — только локально. |
| POST | `/auth/phone/verify-code` | Проверить код без создания аккаунта: `{ phone, code, purpose }`. |
| POST | `/auth/register/email` | Регистрация по e-mail: `{ email, password ≥8, phone, phoneCode, birthDate: YYYY-MM-DD }`. Телефон обязателен и уже должен быть подтверждён кодом. Возвращает `{ user, tokens, nextStep }`. |
| POST | `/auth/social` | Соц. вход: `{ provider: APPLE\|GOOGLE\|VK, idToken }`. Без телефона отвечает `{ pendingIdentity: true, nextStep: "PHONE_REQUIRED" }` **без токенов**; с `phone+phoneCode` привязывает идентичность к существующему аккаунту (Q9) или создаёт новый. |
| GET | `/auth/documents` | Версии принимаемых документов. |

Правила:
- 18+ проверяется на сервере по `birthDate` (400 `UNDERAGE`), верхняя граница 120 лет.
- Телефон обязателен при любом способе; соц. вход без телефона не выпускает токены.
- Пароль хранится только как bcrypt-хеш (cost 12) в `auth_identities.passwordHash`.
- Коды SMS хранятся как SHA-256 от `phone:code`, TTL 10 минут, 5 попыток, кулдаун 60 с, ≤3 SMS / 15 минут на номер.

## Сессии

| Метод | Путь | Описание |
|---|---|---|
| POST | `/auth/login/email` | `{ email, password }` → `{ user, tokens }`. Одинаковый 401 для неверного пароля и несуществующего e-mail. |
| POST | `/auth/login/phone` | `{ phone, code }` (код с purpose LOGIN). |
| POST | `/auth/refresh` | `{ refreshToken }` → новая пара токенов; старая сессия отзывается. Повторное использование старого refresh → 401 `TOKEN_REUSED` **и отзыв всех сессий пользователя**. |
| POST | `/auth/logout` | Bearer. Отзыв текущей сессии. |
| POST | `/auth/logout-all` | Bearer. Отзыв всех сессий. |
| GET | `/auth/me` | Bearer. Публичный профиль пользователя + шаг регистрации. |
| POST | `/auth/birthdate` | Bearer. Задать дату рождения **один раз** (соц. вход без ДР); повторно — 409 `BIRTHDATE_IMMUTABLE`. |

## Токены

- **Access**: JWT HS256, TTL `JWT_ACCESS_TTL` (по умолчанию 15m), claims: `sub`, `sid`, `st`, `pv`, `ev`.
  Отзыв сессии инвалидирует access до истечения срока (проверка `sid` в БД на каждом запросе).
- **Refresh**: opaque 48 байт, хранится только `sha256(token:JWT_REFRESH_SECRET)`; TTL 30 дней; ротация на каждом использовании, связь `rotatedFromId`.
- Секреты JWT — только env; в production обязательны (env-валидация падает на старте).

## Dev-настройки

- `SMS_PROVIDER=dev-log` — единственный допустимый адаптер (production-провайдер не выбран, Q1).
- `DEV_EXPOSE_SMS_CODE=true` — показывать код в ответе (только локальные тесты).
- `AUTH_DEV_MOCKS=true` + следующий `NODE_ENV` ≠ production — mock проверки соц. токенов `dev:<provider>:<subject>[:email]`.
  Иначе соц. вход отвечает `PROVIDER_NOT_CONFIGURED` (ключи провайдеров не подключены, Q10).

## Коды ошибок

`VALIDATION_ERROR`, `PHONE_INVALID`, `PHONE_NOT_VERIFIED`, `ALREADY_REGISTERED`, `INVALID_CREDENTIALS`,
`CODE_INVALID`, `CODE_EXPIRED`, `TOKEN_INVALID`, `TOKEN_EXPIRED`, `TOKEN_REUSED`, `UNDERAGE`,
`BIRTHDATE_IMMUTABLE`, `PROVIDER_NOT_CONFIGURED`, `ACCOUNT_BLOCKED`, `RATE_LIMITED`.

## Тесты

- Unit: `npm test` — age/date/phone/email утилиты, хеши.
- E2E на PostgreSQL: `DATABASE_URL=… JWT_ACCESS_SECRET=… JWT_REFRESH_SECRET=… npm run test:e2e` —
  14 сценариев (полный цикл регистрации, reuse-detection, 18-, дубли телефона, вход по телефону, соц. вход без/с телефоном, PROVIDER_NOT_CONFIGURED, кулдаун SMS, неверный код, 401/health).

## Ограничения этапа

- Реальная отправка SMS и проверка Apple/Google/VK токенов не проверены: ключи провайдеров не подключены (Q1, Q10).
  Адаптеры для production подключаются без изменения контрактов API.
- E-mail-верификация (письмо) не реализована — `emailVerified=false`; по ТЗ основной обязательный фактор — телефон.
- Rate-limit в тестах — in-memory; в production нужен Redis (модуль готов, конфиг `REDIS_URL`).
