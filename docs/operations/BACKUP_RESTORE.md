# Восстановление из резервной копии: runbook и результат учения

Дата учения: 2026-12-06. Стенд: локальный (PostgreSQL 19, база `loveface_test` → `lf_restore`).

## 1. Проверенная процедура (учение выполнено)

### Бэкап

Production-вариант (рекомендуемый, с docker-стенда):

```bash
pg_dump -Fc "$DATABASE_URL" -f /backup/loveface-$(date +%F-%H%M).dump
# медиа (при local-dev/на диске)
tar czf /backup/media-$(date +%F-%H%M).tgz /path/to/media
```

Требование: версия `pg_dump` должна совпадать с мажорной версией сервера (в учении 17 vs 19 дало
`server version mismatch`; лечится установкой клиента нужной версии или `pg_dump` внутри контейнера:

```bash
docker compose -f infrastructure/docker/docker-compose.yml exec -T postgres \
  pg_dump -U loveface -Fc loveface_dev > /backup/loveface.dump
```

).

### Вариант без pg_dump (логический экспорт, проверен в учении)

Когда клиент не совместим с сервером: схема восстанавливается из миграций, данные — через `COPY`.

```bash
BIN=/usr/lib/postgresql/17/bin
# 1. schema: применить миграции (без PostGIS только на стендах без расширения)
for m in prisma/migrations/*/migration.sql; do
  grep -v 'CREATE EXTENSION IF NOT EXISTS postgis' "$m" | psql -d "$TARGET" -q
done
# 2. data: экспорт каждой таблицы в CSV
for t in $(psql -d "$SOURCE" -tAc "select tablename from pg_tables where schemaname='public'"); do
  psql -d "$SOURCE" -c "\copy \"$t\" to '/tmp/$t.csv' with (format csv, header true)"
done
# 3. импорт с отключёнными FK (иначе порядок таблиц не совпадёт)
psql -d "$TARGET" -c "SET session_replication_role=replica; TRUNCATE $ALL_TABLES CASCADE;"
cat /tmp/import.sql | psql -d "$TARGET"    # SET session_replication_role=replica; + \copy каждой таблицы
# 4. отметки миграций (без этого Prisma считает БД неинициализированной)
npx prisma migrate resolve --applied <init>
npx prisma migrate resolve --applied <auth_identity_password>
npx prisma migrate resolve --applied <discovery_skip>
npx prisma migrate status   # Database schema is up to date!
```

Важно: `TRUNCATE` со списком таблиц должен быть через запятую (`t1,t2,…`), а не пробелы —
иначе синтаксическая ошибка и импорт падает на конфликте ключей.

### Проверка после восстановления

1. `prisma migrate status` → `Database schema is up to date!`
2. API стартует и отвечает: `/api/v1/health` → `{"status":"ok"}`, `/api/v1/config` отдаёт конфиг.
3. Вход сотрудника `/api/v1/admin/staff/login` и `/api/v1/admin/overview` возвращают данные.
4. Сверка количества строк по всем таблицам до/после (в учении — 49/49 совпало).

## 2. Результаты учения (2026-12-06)

| Проверка | Результат |
|---|---|
| Экспорт данных (49 таблиц) | ✅ |
| Импорт в чистую БД | ✅ |
| Совпадение счётчиков по каждой таблице | ✅ 0 расхождений (users 37, profiles 35, messages 14, audit_logs 2893…) |
| `prisma migrate status` | ✅ «Database schema is up to date» |
| API поверх восстановленной БД | ✅ health, public config, staff login, admin overview |
| Миграции продолжаемы после восстановления (resolve — не требуется на prod при `pg_dump`) | ✅ проверено на варианте COPY |

### Найденные ограничения (важно знать при реальном восстановлении)

1. **Версии клиента и сервера `pg_dump` должны совпадать** — иначе дамп не выполняется.
2. **`_prisma_migrations` не входит в пользовательские таблицы** при ручном COPY-экспорте. Без неё Prisma
   считает базу пустой — обязательно перенести эту служебную таблицу или выполнить `migrate resolve`.
3. **PostGIS**: при восстановлении в Postgres без расширения колонка `geography` не создаётся; теряется
   только колонка `location` (координаты хранятся в `latitude/longitude` и не теряются). Для production
   использовать образ с PostGIS.
4. **Порядок импорта** не соответствует FK-порядку: обязательно `session_replication_role=replica`.

## 3. Целевые показатели (заполнить по SLA заказчика)

| Метрика | Значение |
|---|---|
| RPO (допустимая потеря данных) | до 24 ч при ежедневных бэкапах; уточнить |
| RTO (время восстановления) | в учении — минуты; на prod-объёмах пересчитать |
| Частота проверки восстановления | раз в квартал, с фиксацией в этом журнале |

## 4. Журнал учений

| Дата | Объём | Результат | Замечания |
|---|---|---|---|
| 2026-12-06 | test-БД, 49 таблиц | успешно | pg_dump 17↔сервер 19 несовместим; COPY-вариант рабочий |
