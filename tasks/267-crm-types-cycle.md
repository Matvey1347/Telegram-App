---
id: 267
title: Разорвать цикл типов CRM workflow в shared
project: nexeloq
stage: 1
origin: owner
status: accepting
order: 10030
depends: [263]
links: docs/agents/REFACTOR_PROGRAM.md
estimate: 3
---
Граф указывает цикл `packages/shared/src/types/telegram-crm.ts` ↔ `telegram-crm-sales-workflow.ts`. На базе R263 оба импорта являются `import type`, runtime-цикла нет. На свежей базе заново подтвердить импорты; если цикла уже нет, записать доказательство и закрыть задачу без изменений. Если есть, устранить одну обратную зависимость минимальным переносом общего контракта внутри shared, сохраняя публичные экспорты и форму данных. Один PR ≲300 handwritten строк; до и после typecheck shared и потребителей, существующие контрактные тесты и architecture check. Приёмка: существующие импорты собираются и типы ответов неизменны. Отдельно issue и PR, ревью другим провайдером.
