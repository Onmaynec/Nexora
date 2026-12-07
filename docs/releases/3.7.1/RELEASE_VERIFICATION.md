# Nexora 3.7.1 — Communities Hardening: verification

Статус: implementation candidate. Внешние gates остаются pending в [current.json](../../../release-evidence/current.json).

| Проверка | Регрессия |
|---|---|
| Реальный server startup | `test/startup-schema-hardening.test.cjs`: future/invalid marker, неизменность файла, WAL, state_meta, матрица реальных схем 6–10, legacy JSON, serverId, версия внутри транзакции |
| Восстановление | `test/communities-stabilization.test.cjs`, `test/stable-core-reliability.test.cjs`, `test/reliability.test.cjs`: encrypted snapshots, отклонение future schema, recovery и сохранение вложений |
| Scoped realtime | `test/community-realtime-scale.test.cjs`: 10 000 синтетических подписок, выборка по scope, смена scope, unsubscribe/disconnect, удалённая сессия, отключённая учётная запись и private permission; реальные Socket.IO в Communities regression |
| Совместимость | Основная schema 10, Communities 1; REST/Socket.IO wire contract неизменен, Communities opt-in |

Запуск: `npm run release:check`. Синтетические подписки не равнозначны 10 000 одновременно подключённым сетевым клиентам. Полная installed/accessibility/production acceptance, независимый security review, подпись, SHA256SUMS.txt и redownload evidence остаются внешними gates.
