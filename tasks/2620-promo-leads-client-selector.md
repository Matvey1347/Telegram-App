---
id: 2620
title: Выбор клиента и управление типами заливов
project: nexeloq
stage: 1
status: in_progress
order: 26200
links: issue #2620
origin: owner
estimate: 2
---

При открытии поля клиента в промо «Заливы» показывать клиентов со статусом CRM
`LEADS`. Поиск должен находить клиентов в других статусах. Сохранённый выбор
виден при повторном открытии, клиента можно убрать, если у промо есть тип.

После #2617 использовать общий `IconNameField` из
`apps/web/src/components/ui/v2/icon-name-field.tsx` для команды «Добавить тип
залива» рядом с вкладками в `ads-workspace.tsx`. Использовать каталог типов
в селекторе `promo-lead-types-field.tsx` и в запросе списка в
`use-ads-workspace-reads.ts`. Все три файла находятся в
`apps/web/src/components/features/growth/ad-campaigns/`.

Для хранения новых типов до назначения на промо нужен каталог в рабочем
пространстве. Текущие `Promo.leadTypes` остаются строками. Объединение каталога
с введёнными ранее типами и серверный фильтр относятся к
`apps/api/src/domains/growth/promos/promo-leads.ts`, `dto.ts`,
`promos.service.ts` и `promos.controller.ts` в той же папке. Изменение хранения
потребует согласованных изменений `apps/api/prisma/schema.prisma` и миграции.
