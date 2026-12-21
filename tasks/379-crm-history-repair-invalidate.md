---
id: 379
title: Web: кнопка ремонта истории CRM не обновляет кэш (H-5)
project: nexeloq
stage: 1
origin: agent
status: queued
order: 379
depends: []
links: задача 378; задача 356: H-5
estimate: 2
---

# Web: кнопка ремонта истории CRM не обновляет кэш (H-5)

## Что сделать

`crm-history-repair-button.tsx:14`: `useMutation` меняет сообщения CRM (updated/imported) и не вызывает `invalidateQueries` по ключам CRM-переписок. После завершения обновить кэш переписок и списка. Тест: после `succeed` вызывается invalidate.

## Регрессионный тест

Тест, падающий до правки (см. «Что сделать»).

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first; записей на проде нет.

## Рамки

Один PR до 300 рукописных строк, секреты не печатать.
