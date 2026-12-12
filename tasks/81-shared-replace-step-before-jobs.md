---
id: 81
title: Общий шаг «удалить старое, создать, откатить» в cross-promotion-plan-scheduling до перевода в задания
project: nexeloq
stage: 1
status: queued
order: 11
depends: []
links: найдено при плане R27 (PR #75)
estimate: 3
---
cross-promotion-plan-scheduling.service.ts (748 строк) держит шесть потоков с копиями удаления и отката. Вынести общий шаг до перевода в серверные задания (R27): сэкономит чтение ~500 строк на каждый из PR 7, 12, 13 плана docs/architecture/SERVER_JOBS.md. Чистое перемещение без смены поведения, существующие тесты зелёные, файл сокращается, baseline architecture-check уменьшается. Перед задачами 78 и 79 (они правят те же потоки).
