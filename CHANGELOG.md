# Changelog

## [3.6.2] — Unreleased — Scalability & Core Reliability

- Атомарная точечная запись текстового сообщения, события и уведомлений без клонирования истории.
- Индексированное окно вокруг сообщения, scoped FTS и SQL-сводки диалогов.
- Узкие транзакции для сессий, маркеров прочтения и состояния push; ленивые черновики для legacy операций.
- Сервис отправки, репозиторий сообщений и отдельный модуль маршрутов истории.
- Повторная проверка отзыва подписки и приватности непосредственно перед push-отправкой.
- Воспроизводимый нагрузочный сценарий 100 000–1 000 000 сообщений с reconnect и p95/p99.
- Подписанная публикация остаётся заблокированной.

## [3.6.1] — Unreleased — Core Hardening

- Кэшированная проверка SQLite и фоновая диагностика в worker.
- Атомарное сохранение приватности и явная сериализация legacy API.
- Общие лимиты поиска/заявок и срок действия заявок для legacy и v3.
- Автоматическое шифрование резервных копий, ротация ключей, потоковое чтение/запись.
- Журнал восстановления базы и вложений с откатом при прерывании.
- Публикация остаётся заблокированной до подписанной приёмки.

## [Unreleased] — Nexora 3.7.0 Communities (experimental source)

### Community Hub Content Pack

- Добавлен закрытый по умолчанию каталог сообществ на одном Local Server: поиск, список доступных публичных сообществ и модераторские заявки на вступление.
- Появились редактируемые правила сообщества с номером редакции и обязательным серверным подтверждением перед отправкой сообщений.
- Добавлен календарь событий: создание и отмена мероприятий, участие «Буду / Интересно / Не пойду», подсчёты RSVP и постраничная история.
- В пользовательских ролях появилась возможность делегировать `events.manage`. Вступление по заявке проверяется транзакционно с учётом блокировок и ограничения на 10 000 участников.
- Исправлена перестановка видимых каналов и категорий ролью `channel.order` без доступа к скрытым каналам (#125). Невидимые элементы сохраняют свои позиции.
- Созданы задачи #123 и #124 по пагинации очереди жалоб и аудита. Проверки новых маршрутов и доступа добавлены в `test/communities-hub.test.cjs`.
- Эта итерация является экспериментальным обновлением исходников, не подписанным и не опубликованным релизом `v3.7.0`.

### Added

- Text conversations in community channels: SQLite history, cursor pagination, deduplicated retries, soft delete and moderation.
- Private-channel access checks on every message operation; announcement publishing through the new `channel.announce` permission for owners, moderators and eligible custom roles.
- In-app channel selection, message composer, older-history loading, scoped polling and responsive message layout.
- Integration regression suite for membership, private-channel revocation, announcements, idempotency, ban enforcement and cursor stability.

### Security and compatibility

- No unrestricted Socket.IO broadcast of community messages; authenticated polling remains in place until recipient-scoped realtime delivery is implemented.
- Experimental tables do not change existing rooms or production schema 10. Deleted channels have their message history removed.
- This is **not** a published 3.7.0 release. Connect 3.6.0 must complete external acceptance and publication first; Communities #78 remains open.

## [3.6.0] — Unreleased — Connect Stabilization (кандидат, не опубликован)

### Стабилизация после аудита

- #127: повторная проверка активной сессии при событиях Socket.IO и в очереди записи.
- #129: аварийный read-only запрещает пользовательские мутации и приостанавливает запланированные сообщения.
- #126: манифест резервной копии v2 содержит размеры и SHA-256 вложений; проверка отклоняет отсутствующие и повреждённые файлы.
- #133: ключи идемпотентности контактных операций привязаны к запросу; запись результата и изменение состояния атомарны.
- #131: составной курсор истории (время, ID) без пропусков на границе страницы.
- #128, #130: обновлены зависимости; security gate проверяет production и полное дерево, включая Electron.
- #139: кэш PWA синхронизируется с версией.
- #138: актуализированы описание кандидата, архив релизов и резервный каталог сайта; неопубликованная версия не выдаётся за скачиваемый релиз.
- #145 и #77 остаются открыты до внешней приёмки и подтверждённой подписанной публикации.

Подробнее: [Connect Stabilization](docs/releases/3.6.0/STABILIZATION.md).

### Added

- Contact request lifecycle, privacy-aware user search, block-aware profiles and access-validated deep links.
- Scoped presence, last-seen precision and server-filtered read-receipt visibility.
- One-to-one WebRTC, voice calls with participant-bound Socket.IO signaling, minimal call history and short-lived TURN credentials.
- Additive SQLite schema 10 migration with verified backup, transaction, integrity and downgrade protection.

### Fixed

- Legacy profile and message response filters now reject missing privacy context and stop with a sanitized error on transformation failure rather than forwarding the original response.
- Audio-device enumeration no longer rebinds call handlers and closes active WebRTC media; selecting an input while idle does not request microphone access.
- Android debug builds generate BuildConfig for the displayed package version.
- The security invariant audit checks signed 3.6.0 release policy and reports vulnerable production packages without downgrading its failure gate.

### Security

- Call signaling validates active session, participant scope, contact/block policy, state, sequence, payload bounds and rate limits.
- Voice media is not stored by Local Server; diagnostics exclude SDP, ICE candidates, IP addresses and secrets.
- Stable publication remains blocked pending signed artifacts, independent review and installed cross-platform call acceptance.

## [3.5.0] — 2026-07-25 (unsigned manual release)

### Added

- Mobile Continuity replay/outbox, scoped offline state, PWA lifecycle, Android hardening, privacy-safe push and resumable media.
- Additive SQLite schema 9 with verified migration and diagnostics.

### Security

- Device-scoped encrypted push tokens, strict server-side media validation and access/policy revalidation.

### Release status

- Published as a normal GitHub Release with explicitly unsigned Windows and Android artifacts. Installation is manual; signed auto-update metadata is not included.


Формат основан на Keep a Changelog. Версии следуют Semantic Versioning.

## [3.4.0] — 2026-07-24 (Release candidate)

### Stable Core

- ordinary server-readable messaging is the only writable messaging path;
- executable Trust Core, MLS routes/recovery/socket transport, encrypted-upload writes and `ts-mls` are removed;
- schema 8 legacy IDs, timestamps, epochs, ciphertext and audit provenance remain available through an immutable read-only viewer/export;
- legacy HTTP and Socket.IO mutations terminate with `LEGACY_READ_ONLY`; Server never decrypts retained legacy ciphertext.

### Sessions, reliability and diagnostics

- server-owned device/session inventory supports targeted remote revoke, revoke-all-others, `session.revoked`, `device.updated` and immediate target Socket.IO disconnect;
- backup verification is non-restoring and allowlisted; migration/restore cover integrity, WAL, free-space, future-schema, disk-full and rollback failure paths;
- stable errors include safe `code`, `message`, `requestId` and details without leaking stack, SQL or secrets.

### Release and compatibility

- Client and Server use separate signed updater channels with downgrade/prerelease rejection and `UPDATE_SIGNATURE_INVALID` tamper handling;
- version metadata is synchronized across package, lockfile, Client and Android (`versionCode 30400`);
- official stable publication requires verified `v3.3.4`, Authenticode identity/timestamp evidence, Windows 10/11 installed `3.3.4 → 3.4.0` acceptance, independent review and final green gates;
- `3.4.0` remains a release candidate until those external evidence requirements are complete.

## [3.3.4] — 2026-07-24 (Post-MLS prerequisite source baseline)

### Changed

- merged the post-MLS prerequisite implementation into `main` through PR #70;
- ordinary chats no longer bootstrap or depend on Trust/MLS state;
- legacy secure history became terminal read-only without server-side decryption;
- release consistency, security, Android, schema 8 soak, focused regressions and both website pipelines were brought to a green source baseline.

### Release state

- source baseline merge commit: `6202bbdf8ff636711d9874452958df5dd40d9656`;
- published tag/assets remain a separate prerequisite evidence requirement for the `3.4.0` stable workflow.

## [3.3.3] - 2026-07-23

### Fixed
- Collective room goals now use a validated accessible dialog, support owner/moderator creation, enforce one active goal, and preserve atomic contributions/refunds.
- Voice messages now have live microphone-level waveforms, persistent waveform metadata, animated playback progress, drag/keyboard seeking, finite duration handling, and 1×/1.5×/2× speed.
- Pulse catalog entitlements now apply visible profile, message, reaction and room effects after Sandbox or Cloud purchases.
- Purchase requests now carry a stable Idempotency-Key in both the header and compatibility body, preventing the failed confirmation flow and duplicate debits.
- MLS conversations force a remote epoch check on open and can safely rejoin through a fresh Welcome without plaintext fallback.

### Security
- Pulse effects are resolved only from the server-owned catalog allowlist; client-provided effects are ignored.
- MLS state recovery removes only the authenticated current device from the group and requires another verified active peer before rejoining.

## [3.3.2] — 2026-07-23

### Исправлено

- version metadata, current documentation и release evidence приведены к одному источнику истины;
- current-ссылки на устаревшую Release Verification 3.2.4 заменены актуальными;
- Architecture, Security Model, Android README, Project Index, Security/Support policies, Admin/Tester/Deployment/Operations guides, Product Overview, Release Policy/Checklist, branch index, issue template и публичный сайт больше не содержат противоречивых current claims;
- current feature baselines, ранее ошибочно обозначенные как текущая версия 3.2.4, нормализованы как линия 3.3.0+ при сохранении исторических release-specific документов.

### CI и выпуск

- добавлен release consistency gate для package, lockfile, Android metadata, Client handshake, 24 current documentation surfaces, website fallbacks и release evidence;
- добавлены негативные регрессии для Android version drift, stale Security Policy и устаревшей current verification-ссылки;
- release evidence workflow скачивает опубликованные Client, Server, Android и PWA assets, проверяет SHA-256, PE/ZIP integrity и обязательное содержимое;
- `CHANGELOG.md` закреплён как единственный канонический release history, а `RELEASE_HISTORY.md` оставлен указателем.

### Организационная очистка

- конфликтующие устаревшие PR #30 и #31 закрыты;
- obsolete automation PR #6 и #7 закрыты;
- экспериментальный Rust/OpenMLS PR #11 закрыт как superseded отдельным текущим JavaScript/`ts-mls` Trust/MLS-контуром.

### Совместимость

- schema 8, API v3 и Trust/MLS API v4 сохранены;
- runtime code, зависимости, migrations и пользовательские функции не изменены.

## [3.3.1] — 2026-07-23

### Исправлено

- установленный Windows Nexora Server больше не завершается при запуске с `MODULE_NOT_FOUND: ../shared/pulse-catalog.cjs`;
- обязательный каталог `shared/**/*` включён в Electron Server payload и `app.asar`;
- release config validation проверяет packaging manifest, наличие Pulse catalog и exports `catalogItem`/`publicCatalog`.

### Тесты и выпуск

- дефект сначала подтверждён падающим regression test, затем исправлен тем же контрактом;
- Windows check, unit/API/integration, performance, security, Linux, schema 8 soak, Android и focused 3.3 gates прошли;
- тег `v3.3.1` указывает на release commit `a7d5a7f020051bb837b67df437de90b2cd96958a`;
- GitHub Release опубликован как явно маркированный `UNSIGNED-TEST` prerelease с Client, Server, Android, source, PWA, SPDX SBOM и SHA-256 checksums;
- `latest.yml` и `.blockmap` не опубликованы, поэтому production updater не принимает неподписанные сборки.

### Совместимость

- Local Server schema 8, API v3 и Trust/MLS API v4 сохранены;
- миграция базы, новые зависимости и изменение конфигурации не требуются.

## [3.3.0] — 2026-07-23

### Добавлено

- серверный каталог Импульсов для оформления профиля, сообщений, реакций и возможностей комнат;
- атомарные Cloud/Sandbox purchases с double-entry ledger, idempotency и entitlements;
- самостоятельные Sandbox goals, contributions, refunds и receipts без обращения к отключённому Cloud;
- доступные in-app confirmation dialogs для удаления обычных и защищённых сообщений;
- полный release pipeline для signed builds или явно маркированных Client/Server/Android UNSIGNED TEST artifacts;
- переработанный сайт 3.3.0 с live GitHub data, direct downloads, signature labels и RU/EN.

### Исправлено

- MLS Welcome recovery больше не исчерпывает общий device bucket при открытии личных диалогов и комнат;
- Client объединяет параллельные recovery requests, соблюдает backoff и Retry-After;
- Sandbox endpoints больше не создают 409 для receipts и 503 для room goals;
- Cloud Account fallback не показывает undefined, а LOCAL TEST MODE не выходит за границы;
- voice waveform нормализуется по RMS/peak, отображает разную высоту и played-state;
- инертная иконка замка удалена из secure composer;
- website headings не пересекаются на кириллице, language/GitHub controls доступны для pointer и keyboard;
- Stripe webhook raw body не изменяется JSON middleware.

### Безопасность

- room purchases проверяют owner role, membership и ban на сервере;
- отрицательный баланс, client-defined price и повторное списание запрещены;
- unsigned test binaries не публикуют latest.yml или blockmap и недоступны production updater;
- plaintext downgrade и paywall для базового общения не добавлены.

### Совместимость

- Local Server schema 8 сохранена;
- Cloud DB получает additive migration impulse_purchases;
- API v3 и Trust/MLS API v4 расширены совместимо;
- обновление поддерживается с 3.2.0–3.2.5.

## [3.2.5] — 2026-07-22

### Исправлено

- команды `plus grant`, `plus revoke` и `impulses grant|revoke` теперь сохраняют канонический `userId` и не передают `undefined` в SQLite;
- MLS group-creation race ожидает Welcome в фоне вместо немедленного `MLS_WELCOME_PENDING`;
- история чата больше не очищается при каждом bootstrap refresh, а сообщения отправляются через оптимистичную encrypted outbox без блокирующего полного обновления;
- изображения и голосовые автоматически расшифровываются локально и отображаются в привычном inline-виде;
- интерактивная сеть ограничена только областью истории сообщений;
- элементы управления и scrollbars Nexora Server больше не используют выбивающиеся системные стили.

### Добавлено

- красивое доступное окно описания обновления внутри Nexora Client;
- локальная команда `release:windows` без требования сертификата и отдельная `release:windows:signed` для подписанного production build;
- real-SQLite regression coverage для Pulse Sandbox и UI/performance contracts 3.2.5.

### Совместимость

- schema 8, API v3 и Trust/MLS API v4 остаются совместимыми; миграция базы не требуется.

## [3.2.4] — 2026-07-22

### Fixed

- Client auto-update service is initialized before renderer access, keeps its scheduler alive and derives a stable result even when the updater does not emit a terminal event;
- manual Client update checks now return actionable current, available, network and missing-signed-release states;
- Server developer commands accept copied documentation placeholders such as `<netrox>` and `[1]`, and IPC preserves stable command error codes;
- verified devices waiting for MLS Welcome request recovery from active group members and retry the claim automatically, restoring text, media and voice sending when another active member is online.

### Added

- post-update release summary with “Подробнее”, “Закрыть” and “Не показывать снова”;
- Windows Client test mode with a live PowerShell log console and a dedicated Start Menu shortcut;
- branded Russian NSIS installer assets for Client and Server.

### Compatibility

- Local Server schema remains 8; API v3 and Trust/MLS API v4 remain compatible; no database migration is required.

## [3.2.3] — 2026-07-22

### Security

- Trust device registration validates that the MLS BasicCredential is exactly bound to the authenticated user and candidate device, and rejects reuse of one Ed25519 key for both identity proof and MLS signatures;
- active Trust devices are limited to 16 per user; duplicate registration remains idempotent and revoked devices release capacity;
- unclaimed MLS KeyPackage inventory is limited to 32 per device and 256 per user, with atomic enforcement and expired-row cleanup;
- Trust directory, enrollment, KeyPackage and recovery endpoints use bounded shared sliding-window rate limits with stable `RATE_LIMITED` errors and `Retry-After`;
- Trust audit metadata now uses an action-specific primitive allowlist instead of a shallow key blacklist;
- room conversation access fails closed when an inconsistent active ban and stale membership coexist;
- missed MLS commit recovery verifies group scope, contiguous epochs, ciphertext hash, duplicate hashes and every public-state hash before persisting state;
- hourly maintenance removes expired sessions, login history older than 90 days and stale persistent rate-limit buckets.

### Confirmed existing protections

- CSRF and Origin validation, Socket.IO Origin rejection, AES-GCM sealed IndexedDB state, exact opaque attachment size/hash/quota checks and server-side MLS replay constraints were already present and remain covered by release security gates.

### Compatibility

- Local Server schema remains 8; API v3 and Trust/MLS API v4 remain compatible; no database migration is required.

## [3.2.2] — 2026-07-22

### Fixed

- устранён renderer crash `TRUST_NOT_CONFIGURED` при холодном входе в Web/PWA и Electron Client;
- Trust scope теперь конфигурируется до запуска дочерних passive effects, читающих локальные E2EE-черновики;
- чтение encrypted draft в коротком pre-configuration окне возвращает пустое состояние вместо синхронного исключения;
- реальные ошибки Trust platform, регистрации устройства и IndexedDB по-прежнему отображаются явно.

### Changed

- версия Client, Server, Android metadata, package и lockfile синхронизирована как `3.2.2`;
- schema 8, API v3 и Trust/MLS API v4 сохранены без миграции и breaking changes.

### Tests

- добавлена регрессия порядка parent layout effect / child passive effect при первичной Trust-настройке;
- добавлен контракт безопасного чтения E2EE-черновиков до завершения Trust configuration.

## [3.2.1] — 2026-07-22

### Fixed

- после успешной аутентификации Client больше не зависает на экране «Собираем ваши чаты»: `/api/bootstrap` загружается до Trust enrollment и подключения device-scoped Socket.IO;
- закрытие Nexora Server больше не вызывает Electron main-process dialog `PulseRepositoryError: SQLite store закрыт`;
- Pulse и Trust status корректно формируют stopped-state snapshot после закрытия SQLite, не скрывая неожиданные ошибки базы;
- параллельные stop/quit вызовы Nexora Server сериализованы в один shutdown и не используют закрывающийся instance.

### Changed

- версия Client, Server, Android metadata, package и lockfile синхронизирована как `3.2.1`;
- schema 8, API v3 и Trust/MLS API v4 сохранены без миграции и breaking changes.

### Tests

- добавлена регрессия bootstrap-before-Trust;
- добавлены проверки Pulse status после закрытия repository и обязательного проброса неожиданных SQLite errors;
- добавлена интеграционная проверка schema 8 status после `instance.close()`.

## [3.2.0] — 2026-07-22 (Source/PWA prerelease)

### Added

- Local Server schema 8 с Trust device directory, одноразовыми challenge, KeyPackage, Welcome, MLS group/commit/replay state и Trust audit;
- Ed25519 device identity, proof-of-possession registration, подтверждение и отзыв устройств;
- Trusted Devices UI с fingerprint, verify/revoke, self-revoke и полной очисткой локального Trust scope;
- browser MLS engine для `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519`;
- ciphertext-only Secure Message Pane, encrypted local drafts/cache/state и durable MLS outbox;
- AES-256-GCM encrypted files, images и voice с versioned descriptor внутри MLS application content;
- opaque v4 attachment API с exact-size/SHA-256 validation, pending expiry, cancel и one-time atomic claim;
- локальные image preview, voice recording/playback, upload progress/cancel и verified download;
- missed-commit recovery, conversation-scoped Welcome и Alice/Bob interoperability coverage;
- реальные REST/Socket.IO plaintext-downgrade и attachment transport regression tests;
- device-scoped secure realtime: socket-to-device binding, verified MLS member rooms, targeted revoke disconnect и local Trust wipe;
- schema 8 soak gate с повторными mutations, backup и SQLite integrity checks;
- migration/rollback, administrator/tester и Trust Core readiness documentation.

### Changed

- development version синхронизирована как 3.2.0 для package, lockfile, Android и Client handshake;
- Local Server schema 7 автоматически мигрирует к schema 8 до network listen с backup и integrity checks;
- conversation с активной MLS group больше не использует legacy plaintext message/upload path;
- room с запретом любого из `files/images/voice` блокирует весь opaque E2EE media path fail-closed;
- release security audit проверяет Trust challenge-response, non-extractable device keys, AES-GCM local wrapping, socket-to-device binding, verified-device-only MLS delivery, targeted revoke disconnect, replay protection, plaintext guards и encrypted-media boundary.

### Fixed

- отклонённая `SqliteStore.mutate()` операция больше не оставляет внутреннюю serial queue в rejected-состоянии и не ломает последующий `flush()`, shutdown или следующую mutation;
- pending attachment недоступен до MLS claim, а failed claim освобождает replay reservation без повторного использования attachment;
- ordinary outbox и offline cache не сохраняют attachment key, исходное имя или MIME отдельными plaintext-полями.

### Security

- Local Server не получает private MLS state и не расшифровывает secure-message content;
- attachment key, IV, source filename, actual MIME, caption, voice duration и waveform находятся только внутри MLS ciphertext;
- устройство должно быть active и verified для KeyPackage/Welcome/commit/ciphertext delivery, а secure Socket.IO event отправляется только в его device-scoped room;
- legacy, unverified и mismatched-device sockets не получают MLS ciphertext; отзыв доверия немедленно отключает целевой socket и инициирует локальную очистку Trust state;
- signed verify/revoke challenge одноразовый, expiring и operation-scoped;
- duplicate/stale/skipped epochs, replayed ciphertext и повторное использование KeyPackage/Welcome/attachment отклоняются;
- attachment ciphertext проверяется по exact GCM size и timing-safe SHA-256, а Client повторно проверяет ciphertext, GCM tag и plaintext hash перед preview/download;
- legacy send/forward/edit/draft/scheduled/poll/bot/upload paths блокируются сервером после MLS activation;
- сервер всё ещё видит uploader, conversation/room scope, attachment ID, ciphertext size, timing, network context и delivery events — metadata confidentiality не заявляется.

### Stable promotion blockers

- metadata minimization/traffic-analysis review beyond the documented boundary;
- расширенная simultaneous-commit/re-add/corrupted-state platform matrix и packaged runtime E2E;
- longer-duration load/soak и extended offline field evidence;
- Authenticode signing-machine checks и независимый cryptographic/application-security review.

Source/PWA prerelease не содержит unsigned updater assets и не заявляется как stable или independently audited E2EE.

## [3.1.2] — 2026-07-21

### Fixed

- крестик глобальной voice-панели полностью очищает active audio state и удаляет source;
- automatic Electron updater запускает initial check, использует single-flight и повторяет проверку каждые 6 часов;
- отсутствие signed latest.yml отображается стабильной причиной вместо необработанной ошибки;
- Pulse API v3 получил функциональную локальную sandbox-модель, управляемую Nexora Server.

### Added

- команды pulse sandbox, plus grant/revoke, impulses grant/revoke и pulse user;
- тестовая Plus-подписка с разовой выдачей 400 Импульсов и локальным audit/ledger.

### Security

- sandbox блокируется при production Pulse Cloud, не создаёт production-подписи и не разрешает реальные покупки;
- баланс sandbox не может стать отрицательным, все изменения выполняются сервером и журналируются.

## [3.1.1] — 2026-07-21

### Added

- liveness, readiness и защищённые Prometheus metrics для Local Server и Pulse Cloud;
- единый developer command registry для CLI и Windows Server Admin;
- аудит изменяющих административных команд без сохранения секретных аргументов.

### Changed

- graceful shutdown переводит сервисы в drain state до остановки workers, HTTP, Socket.IO и SQLite;
- Cloud health использует версию из package metadata вместо жёстко заданной строки.

### Security

- operational HTTP logs получают request ID и рекурсивно скрывают credentials, cookies, passwords, tokens, API keys и signatures;
- metrics endpoint требует bearer token либо loopback source;
- административная консоль не предоставляет shell или eval.

## [3.1.0] — 2026-07-21

### Added

- отдельный Pulse Cloud с double-entry ledger, Stripe Checkout/webhooks, квитанциями, возвратами, dispute handling и room goals;
- Cloud Identity с подтверждением email, TOTP MFA, recovery codes и OAuth 2.1 Authorization Code + PKCE;
- Local Server schema 7, безопасная миграция с backup/rollback и нормализованный entitlement/cache/event контур;
- подписанный Ed25519 account-link flow, Cloud event delta sync и применение entitlement revoke без перезапуска;
- Nexora Plus, 400 Импульсов за подтверждённый период, покупка пакетов, billing portal и cancel-at-period-end;
- новый Pulse Center, Client onboarding и Server setup wizard.

### Changed

- Client/Server версия поднята до 3.1.0 при сохранении API v3 и совместимости с основным messaging-контуром 3.x;
- production Pulse больше не использует локальную активацию Plus: Local Server принимает только подписанные Cloud-решения;
- Pulse UI переведён с sandbox-first API на `/api/v3/cloud-account/*`, `/api/v3/pulse/*` и room-scoped API;
- release check включает syntax, production web build, полный unit/API suite и security audit.

### Fixed

- failed provider event теперь можно безопасно повторить только с тем же payload hash;
- checkout idempotency key нельзя повторно использовать для другого account/product scope;
- schema 7 не откатывается обратно к schema 6 при обычной записи или restore;
- Stripe raw webhook body больше не перехватывается JSON parser Cloud Identity;
- OAuth browser flow и выдача code/attestation завершаются атомарно;
- Cloud write responses содержат подписанный authoritative server/user/room scope.

### Security

- Cloud passwords используют scrypt, TOTP secrets — AES-256-GCM, OAuth/session/email tokens хранятся только как hash;
- MFA recovery code одноразовый, refresh token вращается атомарно, authorization code защищён PKCE S256;
- Local Server проверяет session, CSRF, membership, ban, owner permission, signature, expiry и scope для каждой коммерческой операции;
- Cloud event inbox и provider events защищены от replay и payload substitution;
- Local Server не хранит card data, Cloud password, Cloud session, signing private key или OAuth refresh token.

## [3.0.0] — 2026-07-21

### Added

- единая версия вместо промежуточных 2.0.1–2.7.0: Windows, устанавливаемая PWA и Android-клиент работают с API v3;
- event sequence/delta sync, IndexedDB offline cache, устойчивая outbox и серверные черновики;
- тихая и отложенная отправка, опросы, упоминания, центр уведомлений, ветки и история редактирования;
- custom roles/categories, несколько приглашений, жалобы, апелляции, временные ограничения и pre-approval;
- resumable upload частями с SHA-256 и проверкой фактического MIME;
- TOTP/recovery codes, отдельные Electron sessions для серверов и эксплуатационные metrics/runtime controls;
- bot accounts, hashed scoped tokens, HMAC webhooks с SSRF/DNS-pinning защитой;
- исходный ZIP, PWA ZIP и SPDX SBOM в GitHub Release независимо от наличия Windows-сертификата.

### Changed

- Client/Server protocol поднят до API 3, SQLite — до schema 6 с автоматической pre-migration backup;
- публичные HTTPS-домены поддерживаются наряду с localhost/LAN/Radmin VPN;
- Windows stable release публикуется только после проверки полного набора подписанных assets;
- поиск получил фильтры, а крупные frontend-зависимости вынесены в отдельные chunks.

### Fixed

- карточка профиля больше не падает на `relationship: null` и не оставляет пустое окно после клика по аватару;
- `npm test` остаётся самодостаточным в чистом Linux checkout;
- отсутствие Authenticode secrets больше не скрывает весь релиз: создаётся безопасный Source/PWA prerelease без updater assets.

### Security

- Android всегда отменяет TLS error и запрещает cleartext/mixed content/third-party cookies;
- Electron изолирует cookies/cache по Server ID и сохраняет обязательную проверку подписи обновления;
- bot tokens хранятся только как hash, а webhook secrets шифруются локальным secret service;
- неподписанные `.exe`, `.blockmap` и `latest.yml` никогда не публикуются.

## [2.0.0] — 2026-07-20

### Added

- профили пользователей по клику на аватар, Saved Messages, закладки и chat archive/pin/filter;
- Nexora Plus/Pulse sandbox и подписанный production integration contract;
- коллективные цели комнат и премиальные profile/reaction entitlement;
- FTS5 message index и новые нормализованные schema 5 таблицы;
- GitHub Releases auto-update Client, Windows CI/release workflows и checksums;
- документация архитектуры, Pulse, релиза, безопасности и сопровождения.

### Changed

- persistence заменён на транзакционный diff/UPSERT вместо полного удаления/вставки коллекций;
- основной Client/Server protocol поднят до API 2 и minimum Client 2.0.0;
- dock, message actions, reaction picker и responsive boundaries переработаны;
- аватары открывают единый профиль во всех чатах, списках участников, заявках, блокировках и результатах поиска;
- нулевые счётчики скрываются.

### Fixed

- профиль нельзя было открыть по аватару;
- picker реакций закрывался до клика;
- action bar и hover dock выходили за свои панели;
- повреждённый Pulse Cloud URL выдавал необработанный `TypeError`;
- сохранены исправления подключения 1.0.2 и Windows-сборки 1.0.1.

### Security

- signed Pulse envelopes, HTTPS-only Billing, idempotency и scope/expiry checks;
- production Server не выпускает Plus entitlement самостоятельно, а принимает только подписанное решение Pulse Cloud;
- sandbox-вклады не могут превышать остаток цели, а отмена и истечение цели атомарно возвращают тестовые импульсы;
- ещё не реализованные локально Pulse-возможности закрыты capability gate;
- Electron разрешает только аудиозахват для голосовых и отклоняет запросы камеры;
- 0 production high/critical vulnerabilities на дату релиза.

## [1.0.2] — 2026-07-20

- исправлено применение подтверждённого локального сертификата в Electron session;
- исправлен строгий разбор полного Radmin/LAN IPv4-адреса.

## [1.0.1] — 2026-07-17

- стабильная SQLite-сборка без `better-sqlite3`/`node-gyp`;
- надёжность данных, комнаты, медиа, безопасность и Windows release surfaces.

## [0.3.0] — 2026-07-16

- объединённый RC с SQLite, профилями, поиском, outbox и Violet Grid.

[3.3.1]: https://github.com/Onmaynec/Nexora/releases/tag/v3.3.1
[3.2.1]: https://github.com/Onmaynec/Nexora/compare/v3.2.0...v3.2.1
[3.2.0]: https://github.com/Onmaynec/Nexora/releases/tag/v3.2.0
[3.1.2]: https://github.com/Onmaynec/Nexora/releases/tag/v3.1.2
[3.1.1]: https://github.com/Onmaynec/Nexora/releases/tag/v3.1.1
[3.1.0]: https://github.com/Onmaynec/Nexora/releases/tag/v3.1.0
[3.0.0]: https://github.com/Onmaynec/Nexora/releases/tag/v3.0.0
[2.0.0]: https://github.com/Onmaynec/Nexora/releases/tag/v2.0.0
[1.0.2]: https://github.com/Onmaynec/Nexora/releases/tag/v1.0.2
[1.0.1]: https://github.com/Onmaynec/Nexora/releases/tag/v1.0.1
[0.3.0]: https://github.com/Onmaynec/Nexora/releases/tag/v0.3.0
