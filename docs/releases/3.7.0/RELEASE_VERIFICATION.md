# Nexora 3.7.0 — Communities: verification

Статус: implementation candidate. Внешние gates остаются pending в [current.json](../../../release-evidence/current.json).

| Проверка | Набор |
|---|---|
| Миграция | Legacy SQLite tables/data, зашифрованная копия,fault injection с rollback DDL, повторный запуск, неподдерживаемая версия, unique owner; реальное восстановление managed encrypted backup schema 10, повторная миграция, отклонение future schema |
| Модерация | 151 жалоба, старая открытая жалоба, 150+ действий, одинаковые timestamps, некорректный/чужой курсор, приватные audit targets |
| Realtime | Реальные Socket.IO клиенты, скрытые каналы, отзыв роли/бан, invalidation без содержимого, удаление за пределами последней страницы, reset cursor |
| Архив | Сохранение истории, восстановление, срок, запрет скрытого архива, owner-only purge |
| Квоты | 50 000 активных сообщений, 10 000 tombstones, истечение, восстановление места после удаления |
| 10 000 участников | Реальные HTTP запросы, 100 страниц, гонка последнего приглашения и запрет переполнения, durable anti-abuse buckets |

Запуск: `node --test test/communities*.test.cjs`. Синтетические участники и сообщения не равнозначны 10 000 одновременно подключённым клиентам. UI source/build не является installed accessibility acceptance. Для окончательной приёмки нужны независимый security review, production TURN, подпись, installed matrix, нагрузка с большим количеством активных клиентов, keyboard/mobile accessibility, дальнейшее покрытие onboarding/search/notifications, signed publication Connect и проверка повторно скачанных артефактов. SHA256SUMS.txt и signed assets не создавались.
