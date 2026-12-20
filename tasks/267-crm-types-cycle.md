---
id: 267
title: Разорвать цикл типов CRM workflow в shared
project: nexeloq
stage: 1
origin: owner
status: done
order: 10030
depends: [263]
links: docs/agents/REFACTOR_PROGRAM.md
estimate: 3
---
Граф указывает цикл `packages/shared/src/types/telegram-crm.ts` ↔ `telegram-crm-sales-workflow.ts`. На базе R263 оба импорта являются `import type`, runtime-цикла нет. На свежей базе заново подтвердить импорты; если цикла уже нет, записать доказательство и закрыть задачу без изменений. Если есть, устранить одну обратную зависимость минимальным переносом общего контракта внутри shared, сохраняя публичные экспорты и форму данных. Один PR ≲300 handwritten строк; до и после typecheck shared и потребителей, существующие контрактные тесты и architecture check. Приёмка: существующие импорты собираются и типы ответов неизменны. Отдельно issue и PR, ревью другим провайдером.

## Приёмка — 2026-12-20

Проверено: 2026-12-20 UTC, health API, Nexeloq web и Groshly web вернули версию 9cddd5fc16885cb88495f2ecc705901e21231f0c, которая содержит коммит PR #913 (7017cd610). Это изменение контрактов типов; на проде выполнен косвенный smoke: вход отдельным Test Agent в свежем профиле, API списка рабочих областей вернул Test. Данные не создавались.

Локально: сборка shared, typecheck API и web, architecture:check; тесты CRM sales workflow API (27) и web API/cache (9) прошли. У shared собственного набора тестов нет. В PR #913 общий тип вынесен в отдельный файл, прежние публичные экспорты и значения состояний сохранены.
