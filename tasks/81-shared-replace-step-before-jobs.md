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

проверено: 2026-12-13 UTC, версия d6731bcb (деплой Railway SUCCESS, содержит PR #77; более новые main-деплои SKIPPED), общий шаг вынесен в cross-promotion-placement-replacement.ts, scheduling.service.ts 748→718 строк; jest src/domains/growth/cross-promotion-plans зелёный, pnpm architecture:check passed. Чистое перемещение без смены поведения: прод-публикации не создавались, тестовых данных нет; записи в baseline для файла не было (порог 800), снижать нечего.
