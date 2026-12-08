# История релизов

Предыдущие релизы и проверки документированы в [Ad Sales Financial Integrity](../../qa/AD_SALES_FINANCIAL_INTEGRITY.md) и [Scheduler Recovery](../../qa/SCHEDULER_RECOVERY_HOTFIX.md).

На старте №02.2 локальный HEAD и GitHub main совпали на `32d9fcbdaee72c4dda672668e9ba16b00ec28235`. Кандидат REL-011 находился в рабочем дереве. На тот момент релиз №02.2 ещё не был выполнен.

Кандидат №02.2 `9340fb4c` проверен [шестью jobs GitHub CI](https://github.com/Matvey1347/Telegram-App/actions/runs/47600794507) в [PR №11](https://github.com/Matvey1347/Telegram-App/pull/11). Локальный `pnpm release:check` прошёл на совместной контрольной точке №02.2 + №03A. Выкладка была остановлена до получения явного разрешения.

## 2026-12-06 — №02.3 / REL-011

[PR №11](https://github.com/Matvey1347/Telegram-App/pull/11) merged: `b65973fa757a9ddbb6a8c5d2089144c293865828`, дерево идентично `9340fb4c`. Применена только добавочная миграция receipt. Все четыре production services обслуживают release SHA; финансовая сверка без изменений. AI sync и release check PASS. [Отчёт](reports/02.3-REL-011-RELEASE.md). №03 остаётся IMPLEMENTING / NOT_READY, автономная разработка выключена. Следующий промпт — №03K, только по явной команде пользователя.


## 2026-12-06 — №03L.1 / controlled release stopped (NOT DEPLOYED)

Разрешённый SHA 06f64db2 не прошёл дополнительный targeted CRM physical open gate. Исправленный SHA e6be42c1af3e5223392ea606e0816fc5166d82b2 в [Draft PR №12](https://github.com/Matvey1347/Telegram-App/pull/12): 16 files, 0 migrations/schema changes; actual PG/publication 96 suites / 753 PASS, exact independent Turing PASS. [Новый CI 6/6 SUCCESS](https://github.com/Matvey1347/Telegram-App/actions/runs/47694166664), exact final local release:check exit 0 (4859 tests passed, 42 opt-in skipped). Статус UPDATED_CANDIDATE_REQUIRES_APPROVAL; production main и все четыре deployment остаются b65973fa, никаких остановок/merge/deploy/rollback. [Отчёт №03L.1](reports/03L.1-SCHEDULER-FENCING-RELEASE.md). №03 остаётся IMPLEMENTING / NOT_READY, STOPPED_BY_USER.


## 2026-12-06 — №03L.2 / RELEASE_BLOCKED (NOT DEPLOYED)

Утверждённый e6be42c1af3e5223392ea606e0816fc5166d82b2 в [PR №12](https://github.com/Matvey1347/Telegram-App/pull/12), exact [CI 6/6 SUCCESS](https://github.com/Matvey1347/Telegram-App/actions/runs/47694166664), AI sync dry-run/execute/check PASS (0 receipts). Production preflight: один OLD writer, две UNKNOWN send operations, связанный LOCAL retry и отсутствие доказанного прекращения critical admissions/in-flight work. Safe release gate FAILED. OLD остаётся b65973fa; PR draft/open; NEW не запущен, downtime 0 от этой процедуры, rollback не требовался. [Отчёт №03L.2](reports/03L.2-SCHEDULER-FENCING-RELEASE.md). №03 IMPLEMENTING / NOT_READY; STOPPED_BY_USER.


## 2026-12-06 — №03L.3 / RELEASE_BLOCKED — SPECIFIC REMEDIATION REQUIRED

Точный e6be42c1 и [PR №12](https://github.com/Matvey1347/Telegram-App/pull/12), [CI 47694166664](https://github.com/Matvey1347/Telegram-App/actions/runs/47694166664) 6/6 PASS. UNKNOWN/STARTED process-level restart PASS в actual isolated PG, 0 новых send RPC, сохранены будущие deadlines/wake. 428→430 delivery attempts / 1 journal attempt — отдельный finding №04, не причина искусственно очищать UNKNOWN. Calendar gap PASS; OLD admission and in-flight drain gate FAILED. OLD b65973fa работает, 1/1, PR draft, no stop/merge/deploy, downtime 0 от процедуры. [Отчёт](reports/03L.3-RELEASE-UNBLOCK.md). Следующий шаг только отдельно разрешённый 03L.4 OLD-compatible quiescence bridge; автономность STOPPED_BY_USER.

## 2026-12-08 — №03N / локальная контрольная точка

READY_FOR_PHASE_04_WITH_DEFERRED_REQUIREMENTS. №03 PARTIALLY_VERIFIED / DEFERRED. Код `1655ab90d0fbc6bf7a943b8966b782d5cbd8438f`. Production RELEASE_BLOCKED по №03L.3. [Отчёт](reports/03N-PHASE-TRANSITION.md).
