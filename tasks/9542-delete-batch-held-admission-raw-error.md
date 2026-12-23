---
id: 9542
title: "Пакетное удаление поста с удержанным допуском отдаёт сырую ошибку FK"
project: nexeloq
stage: 1
status: queued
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
