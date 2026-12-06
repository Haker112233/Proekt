# Как получить `.ipa`

Workflow `ios.yml` собирает приложение на macOS-раннере и прикладывает
**LoveFace-unsigned.ipa** в артефакты запуска.

1. GitHub → вкладка **Actions** → **iOS build** → **Run workflow** (ветка `main`).
2. Через ~5–10 минут открыть завершённый запуск → раздел **Artifacts** →
   скачать `loveface-ios`.
3. Внутри — `LoveFace-unsigned.ipa` (и подписанный `.ipa`, если заданы секреты).

## Установка на iPhone

Неподписанный `.ipa` ставится с вашим Apple ID:

- **AltStore** (Windows/macOS): https://altstore.io — AltServer + ваш Apple ID,
  подпись на 7 дней (бесплатный аккаунт) или год (платный).
- **Sideloadly**: https://sideloadly.io — подключаете iPhone кабелем, перетаскиваете
  `.ipa`, вводите Apple ID.

Подпись привязана к устройству и Apple ID, поэтому её нельзя сгенерировать заранее —
это ограничение Apple, а не проекта.

## Подписанная сборка (TestFlight)

Добавьте секреты `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`, `APPLE_TEAM_ID`,
`APP_IDENTIFIER` — шаг «Signed build» соберёт `.ipa` для загрузки в App Store Connect.

## Веб-версия (без сборки вообще)

Приложение доступно как PWA: откройте публичный адрес демо-стенда в Safari →
«Поделиться» → «На экран "Домой"».
