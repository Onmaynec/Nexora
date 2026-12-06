# Nexora 3.6.1 — Core Hardening: verification

Статус — implementation candidate; опубликованная стабильная версия не подтверждена.

| Область | Проверки |
|---|---|
| SQLite | Кэш, stale status, worker refresh, hot-path benchmark |
| Privacy | Legacy REST fail-closed, отказ SQL транзакции, существующие realtime тесты |
| Contacts | Общие бюджеты legacy/v3, TTL, CSRF, блокировки |
| Backup | AES-GCM, ротация ключей, чистый dataDir, неверный пароль, очистка temporaries |
| Restore | Fault injection на этапах prepared/old-uploads/new-uploads/database/committed, restart recovery |
| Release | Синхронизация метаданных, CI, security audit, запрет публикации без evidence |

Внешние проверки (независимый security review, production TURN, push, установленные Windows/Android/PWA, подпись, SHA-256/SBOM и post-download smoke) остаются pending в [current.json](../../../release-evidence/current.json). Не считать source CI подтверждением установленного клиента.


## Воспроизводимый микробенчмарк

`node scripts/benchmark-core-hardening.cjs` (Node 24.22.3, 100 000 синтетических сообщений, локальная Linux-среда):

| Операция | p95 до | p95 после | p99 до | p99 после |
|---|---:|---:|---:|---:|
| Статистика + integrity_check vs cached | 213.405 ms | 3.320 ms | 260.283 ms | 8.314 ms |
| Выборка страницы истории (scan/sort vs SQL) | 33.857 ms | 0.094 ms | 43.157 ms | 0.150 ms |

RSS процесса ~144 MiB. Это микробенчмарк, не end-to-end throughput и не длительный soak. #141 не закрывается только по этим данным.
