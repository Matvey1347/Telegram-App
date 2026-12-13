---
id: 81
title: Общий шаг «удалить старое, создать, откатить» в cross-promotion-plan-scheduling до перевода в задания
project: nexeloq
stage: 1
origin: agent
status: done
order: 11
depends: []
links: PR #77
estimate: 3
---
cross-promotion-plan-scheduling.service.ts (748 строк) держит шесть потоков с копиями удаления и отката. Вынести общий шаг до перевода в серверные задания (R27): сэкономит чтение ~500 строк на каждый из PR 7, 12, 13 плана docs/architecture/SERVER_JOBS.md. Чистое перемещение без смены поведения, существующие тесты зелёные, файл сокращается, baseline architecture-check уменьшается. Перед задачами 78 и 79 (они правят те же потоки).

проверено: 2026-12-13 UTC, версия main 93c1ec12, коммит 9ab72af0 в main (общий шаг вынесен в cross-promotion-placement-replacement.ts, сервис 748→718 строк, 3 потока с общим шагом), `jest src/domains/growth/cross-promotion-plans` 19 сьютов / 236 тестов зелёные, `pnpm architecture:check` проходит; запись baseline для файла не требовалась (<800 строк). Чистое перемещение без смены поведения, тестовых данных на проде не создавалось.
