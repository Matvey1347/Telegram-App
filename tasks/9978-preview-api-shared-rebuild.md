---
id: 9978
title: Превью перезапускает API после изменений packages/shared и проверяет сборку
project: nexeloq
stage: 1
status: in_progress
order: 10
origin: agent
links: issue #2338; docs/local-ai-posting.md; scripts/dev/dev-api-build-status.mjs
estimate: 1
---

Дважды за 25.12.2026 после слияния, меняющего `packages/shared`, Nest превью собирался с
«no exported member» и API молча отвечал прежней сборкой до полного `--start`.

Причина: типы проверяет `fork-ts-checker` в отдельном долгоживущем процессе; о правках ему сообщает
webpack, а `packages/shared` для webpack внешний. Пересборка `dist` и touch `main.ts` (задача 9819)
обновляют только рантайм, новый экспорт проверка типов не видит до нового watcher.

Приёмка (локально, на временных копиях и других портах, не на стенде владельца):
`node --test scripts/dev/dev-ai-posting-preview.test.mjs scripts/dev/dev-api-build-status.test.mjs`.

1. Изменение shared: сборка shared, перезапуск только API, успех сообщается после ответа новой сборки.
2. Упавшая сборка API названа в логе (код 1) и в `--status` (код 2), пока сборка не пройдёт.
3. Без изменений в shared API не перезапускается; чужие процессы не получают сигналов.
