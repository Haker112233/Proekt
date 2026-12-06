# LoveFace iOS (SwiftUI)

Первый клиент LoveFace: iOS 17+, SwiftUI, тёмная палитра ТЗ, пять нижних вкладок
(Знакомства · Лайки · Чаты · Профиль · Настройки). Работает против backend `apps/api`
(`/api/v1` REST и `/ws` Socket.IO).

## Что реализовано (реальный код, не макеты)

| Экран | Файл | Реальный API |
|---|---|---|
| Вход | `Features/Onboarding/OnboardingFlowView.swift` | `POST /auth/login/email` |
| Регистрация | там же | `POST /auth/phone/request-code`, `POST /auth/register/email` |
| Лента/свайпы | `Features/Discovery/DiscoveryView.swift` | `GET /discovery/feed`, `POST /likes`, `POST /discovery/skip`, `POST /discovery/skips/restore` |
| Вступительное | там же | `POST /intro-messages` (multipart) |
| Лайки (3 вкладки) | `Features/Likes/LikesView.swift` | `GET /likes/incoming|outgoing|mutual`, `POST /likes`, `POST /likes/decline` |
| Чаты | `Features/Chats/ChatsListView.swift` | `GET /chats`, `PATCH /chats/:id/pin`, `DELETE /chats/:id` |
| Переписка | `Features/Chats/ChatDetailView.swift` | `GET|POST /chats/:id/messages`, `PATCH /chats/:id/mute`, `GET /chats/:id/call-consents`, `POST /chats/:id/calls` |
| Профиль | `Features/Profile/ProfileView.swift` | `GET|PATCH /profiles/me`, media upload, `POST /profiles/me/publish` |
| Настройки | `Features/Settings/SettingsView.swift` | `GET|PATCH /notifications/preferences` |
| Звонок | `Features/Call/CallView.swift` | токен LiveKit приходит с сервера (секрет не покидает backend) |

Инфраструктура: `APIClient` (единый конверт, авто-refresh токена с одной попыткой на 401),
`TokenStore` (Keychain), `RealtimeClient` (обёртка Socket.IO с дедупликацией `eventId` и подписками),
`Theme` (4pt-сетка, палитра, доступные размеры нажатия ≥44pt), offline-состояния
(`EmptyStateView` «Нет соединения» + повтор).

## Иконка приложения

`LoveFace/Assets.xcassets/AppIcon.appiconset/AppIcon.png` — 1024×1024, без прозрачности
(требование App Store); заполняет «слот» иконки, который раньше был пустым.

## Сборка

Требуется macOS 14+, Xcode 15+, [XcodeGen](https://github.com/yonaskolb/XcodeGen):

```bash
cd apps/ios
xcodegen generate
open LoveFace.xcodeproj
```

Дальше в Xcode: выбрать Team (Apple Developer из Q10), запустить на симуляторе/устройстве.
Без Team приложение собирается только под симулятор.

Адрес backend задаётся в `LoveFace/Info.plist` (`API_BASE_URL`), по умолчанию `http://localhost:3000`.
ATS: локальная сеть разрешена (`NSAllowsLocalNetworking`); для прод-домена добавить только HTTPS.

## Зависимости SPM

`project.yml` декларирует два пакета:

- `socket.io-client-swift` — настоящий транспорт WebSocket. Пока зависимость не подключена в сборке,
  `RealtimeClient` работает через `UnavailableRealtimeTransport` и честно показывает «не подключён»
  в настройках; приложение продолжает работать на REST, живые обновления подтягиваются при повторной загрузке.
- `livekit/client-sdk-swift` — медиа-сессия звонков. Без LiveKit-сервера backend отвечает
  `503 PROVIDER_NOT_CONFIGURED`, а `CallView` прямо говорит, что провайдер не настроен (без имитации видео).

Подключение в коде после SPM: реализовать `RealtimeTransport` поверх `SocketManager` и вызвать
`RealtimeClient.shared.use(transport:)`; для звонков — инициализировать `Room` из полученного токена.

## Проверка в среде агента (честно)

- **Собрать и запустить нельзя:** в среде разработки нет macOS и Xcode. Swift-компилятор отсутствует.
  Это ограничение зафиксировано в `PROJECT_STATUS.md`; сборка и прогон на устройстве — на машине заказчика
  или в macOS-CI.
- Что проверено: структура проекта, консистентность моделей с реальными ответами API (поля сверены
  с e2e-тестами backend), соответствие путей API существующим маршрутам, наличие unit-тестов клиента
  (`LoveFaceTests`) для конверта/дедупликации.
- Команда для CI (macOS-раннер):
  ```bash
  xcodegen generate
  xcodebuild -scheme LoveFace -destination 'platform=iOS Simulator,name=iPhone 15' test
  ```

## Доступность и безопасность

- Мин. размер элементов 44×44pt, у иконочных кнопок есть `accessibilityLabel`, у карточки — комбинированная
  озвучка; контраст текста соответствует тёмной теме.
- Токены — только в Keychain, не в логах и не в UserDefaults; выход очищает хранилище и best-effort отзывает сессию.
- Push не содержит текста переписки (серверная гарантия); `aps-environment` в entitlements включается
  после получения Apple Developer (Q10).

## Удаление аккаунта

Экран «Настройки → Удалить аккаунт» (`Features/Settings/AccountDeletionView.swift`) реализует требование
App Store об удалении аккаунта без обращения в поддержку: объяснение последствий, подтверждение вводом
слова, `POST /api/v1/account/deletion-request`, затем локальный выход (сервер отзывает сессии).
Восстановление в течение 30 дней — через API (`DELETE /account/deletion-request`); отдельного экрана
восстановления пока нет.
