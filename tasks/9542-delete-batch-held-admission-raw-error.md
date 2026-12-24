---
id: 9542
title: "Пакетное удаление поста с удержанным допуском отдаёт сырую ошибку FK"
project: nexeloq
stage: 1
status: done
order: 9542
depends: []
links: "повтор задачи 9507; прод-проверка 23.12.2026"
origin: agent
estimate: 1
---
`POST managed-posts/delete-batch` (и `delete-batch-stream`, им пользуется интерфейс) для поста `FAILED`/`UNKNOWN` с допуском планирования, но без неясной отправки в `SendOperation`, отвечает `FAILED` с текстом Prisma про `TelegramManagedPostScheduleAdmission_postId_fkey`. Защита из #1854 есть только в `deleteManagedPost`; `deleteManagedPostsBatch` (`telegram-managed-post-deletion.service.ts`) допуск не проверяет. Пост и допуск при этом сохраняются. Воспроизведено на проде (62e1fb906) на `cmxuyqgsy003h0coni82203y4` в «Test 2».

## Приёмка

Пакетное удаление пропускает такой пост с понятной причиной и действием «сверить с Telegram»; пост и доказательства отправки остаются.

## Регрессионный тест

Пакетное удаление поста с допуском и неясным исходом даёт пропуск с этой причиной, допуск и пост не удалены.

## Сделано (PR #1903)

Пакетное удаление пропускает любой пост с допуском планирования с той же причиной, что одиночное
удаление, до обращения к Telegram. Регресс: `telegram-managed-post-deletion.service.spec.ts`.

Приёмка на проде после деплоя: `delete-batch` для `cmxuyqgsy003h0coni82203y4` («Test 2») даёт
`SKIPPED` с причиной verify-telegram-id, пост на месте.

Остаток из ревью (P2, не блокер): допуск, созданный между выборкой и удалением в том же пакете,
всё ещё даёт ошибку FK; то же окно есть у одиночного удаления.

проверено: 2026-12-23, версия f75f8fbfdffcec32061dfbc1f66ef12bdbfa3902, прод, workspace Test, Test Agent: `delete-batch` и `delete-batch-stream` для `cmxuyqgsy003h0coni82203y4` («Test 2») дали `SKIPPED` (successCount 0, failedCount 0) с причиной verify-telegram-id без текста Prisma; пост остался `FAILED` с прежним `updatedAt`, повторный вызов снова пропущен по удержанному допуску. Новых данных не создано.
