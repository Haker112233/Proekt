# Стенд закрытого тестирования

## Требования

- Linux-сервер (или VPS) с Docker и Docker Compose.
- Домены/сертификаты (например, `api.staging.loveface.<tld>`) — для iOS нужен **HTTPS** вне локальной сети.
- Отдельные секреты, не пересекающиеся с production (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`).

## Запуск

```bash
git clone <repo> loveface && cd loveface
cp .env.example .env   # заполнить DATABASE_URL, REDIS_URL, секреты
docker compose -f infrastructure/docker/docker-compose.yml up -d
cd apps/api
npm ci
npx prisma migrate deploy
npm run build
npm run start:prod     # или pm2/systemd unit
```

Проверка:

```bash
curl -s https://api.staging.../api/v1/health
curl -s https://api.staging.../api/v1/config
```

## Первичный сотрудник модерации

```bash
curl -s -X POST https://api.staging.../api/v1/admin/staff/bootstrap \
  -H 'content-type: application/json' \
  -d '{"email":"admin@test.local","password":"<сильный пароль>"}'
```

Дальше остальных сотрудников создаёт SUPER_ADMIN через `/api/v1/admin/staff`.
Открыть `/admin` — вход по e-mail и паролю.

## Тестовые аккаунты

Регистрация штатная. SMS в закрытом тесте — dev-режим (`DEV_EXPOSE_SMS_CODE=true`), код возвращается в
ответе `phone/request-code`; на публичном запуске это **выключить** (`Q1`).

## Push и звонки на стенде

- APNs/FCM/LiveKit не настроены: приложение показывает статус «не подключено». Это ожидаемое поведение.
- Чтобы протестировать звонки, владелец поднимает LiveKit-сервер и задаёт `LIVEKIT_URL/API_KEY/SECRET`.

## Резервные копии перед тестом

```bash
# PostgreSQL
pg_dump -Fc "$DATABASE_URL" > staging-before-wave.dump
# Медиа (local-dev каталог)
tar czf media-before-wave.tgz /path/to/media
```

Восстановление:

```bash
pg_restore -d "$DATABASE_URL" --clean --if-exists staging-before-wave.dump
tar xzf media-before-wave.tgz -C /path/to/media
```

## Мониторинг волны

- `/api/v1/admin/monitoring` — латентность БД, uptime, память, сессии.
- `/api/v1/admin/moderation/stats` — жалобы, апелляции, заблокированные.
- Логи приложения (`journalctl`/pm2) с маскированием ПДн.

## Безопасность стенда

- Стенд доступен только участникам теста (VPN/basic-auth на прокси).
- В `.env` стенда — отдельные секреты; не переиспользовать production-ключи.
- Реальные ПДн в тесте не использовать: только тестовые аккаунты.
