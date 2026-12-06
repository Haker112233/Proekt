# Приватность и экспорт данных

Дата: 2026-12-06 (Этап 15.3). Право субъекта ПДн (152-ФЗ / аналог GDPR) и требования приватности в iOS.

## Настройки приватности

| Метод | Путь | Ответ |
|---|---|---|
| GET | `/api/v1/privacy/settings` | `{showOnline, showDistance, acceptIntroMessages, introFromVerifiedOnly, visibility}` |
| PATCH | `/api/v1/privacy/settings` | те же поля (частичное обновление) |

- `visibility`: `PUBLIC` (видимость в ленте) / `HIDDEN` (скрыта). `HIDDEN` реально исключает анкету
  из ленты других пользователей и из `GET /discovery/profiles/:id` (404); владелец видит свою анкету.
- `showDistance=false` — в чужой карточке `distanceKm = null`; `showOnline=false` — `isOnline = false`.
- Значения по умолчанию: онлайн и расстояние показываются, вступительные принимаются.
- Неизвестные поля отклоняются (`400 VALIDATION_ERROR`, whitelist DTO).

## Экспорт моих данных

`POST /api/v1/privacy/export` → `200` JSON:

```json
{
  "exportedAt": "2026-12-06T…Z",
  "format": "loveface-export/1",
  "truncated": { "messages": false, "views": false },
  "account": { "id": "…", "status": "ACTIVE", "email": "pr***@test.local", "phone": "***0001",
               "birthDate": "1990-01-01", "createdAt": "…", "consentDocumentVersions": "…" },
  "profile": { "displayName": "…", "bio": "…", "cityName": "…", "interests": ["…"], "goals": ["…"],
               "photos": [{ "id": "…", "sortOrder": 0 }], "videos": [] },
  "settings": { "privacy": { "…": "…" }, "notifications": { "…": "…" } },
  "messages": [ { "id": "…", "chatId": "…", "type": "TEXT", "textContent": "…", "createdAt": "…" } ],
  "likes": { "outgoing": [], "incoming": [], "incomingCount": 0 },
  "favorites": [], "views": [], "reports": [], "deletionRequests": []
}
```

Правила:

- **не включается**: хэши паролей, токены/идентификаторы сессий, ключи хранилища, чужие персональные
  данные (вместо имён собеседников — их профильные идентификаторы);
- контакты маскируются частично (`pr***@domain`, `***0001`), поскольку файл может быть переслан;
- объём ограничен: сообщения — 5 000 последних, история просмотров — 1 000; признак `truncated`
  показывает, что данные урезаны;
- лимит: 3 экспорта в сутки (`RATE_LIMITED`).

Экспорт возвращается в ответе API (клиент может сохранить файл сам). Ссылок на скачивание на сервере
нет — данные не дублируются в хранилище. В iOS пока показывается сводка; сохранение файла
на устройство — задача следующей итерации клиента.

## E2E

`test/privacy.e2e-spec.ts`: сохранение/валидация настроек; экспорт содержит анкету и сообщения,
маскирует e-mail/телефон, не содержит `passwordHash|token|storageKey`; без авторизации — 401.
