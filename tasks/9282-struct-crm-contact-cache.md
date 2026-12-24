---
id: 9282
title: Cache patch контактов CRM — шаг 2 (STRUCT-21)
project: nexeloq
stage: 2
status: done
order: 10130
depends: [9281]
links: docs/audits/2026-12-20-structure.md STRUCT-21
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-21. Файлы: apps/web/src/lib/features/growth/telegram-crm-query.ts:21,85.

Шаг: Contact/inbox patch (unread и др.) вынести в `telegram-crm-contact-cache.ts` по тому же шаблону.

Тесты до/после: Cache tests unread/inbox до и после; риск устаревшего кэша.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

Реализовано: PR #1599 (commit a76d70eda). Перепроверено 2026-12-23 на origin/main c1b2685b6: тела patchPage, patchCrmContactCaches, paginationAfterRemoval, removeCrmInboxPeer, patchCrmInboxPeer совпадают с кодом до переноса, набор экспортов telegram-crm-query.ts тот же; все CRM-тесты web, web typecheck и `pnpm architecture:check` зелёные; источник 200 → 107 строк, новый telegram-crm-contact-cache.ts 104. UI и строки не менялись. Осталась дымовая проверка прода.

проверено: 2026-12-23 02:58 UTC, версия 723adac9094475c81b529cd15c19d1bc558c98c1 — прод, workspace Test под Test Agent: тестовый контакт ZZ-TEST-268-0418 переведён из «Без статуса» в VIP и обратно; счётчики и колонки доски обновились без перезагрузки (94→93→94, VIP 0→1→0), после перезагрузки то же; оба PATCH 200; inbox открывается. Новых данных не создано. removeCrmInboxPeer/patchCrmInboxPeer в UI не вызываются — покрыты только тестами.
