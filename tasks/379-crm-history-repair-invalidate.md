---
id: 379
title: Web: кнопка ремонта истории CRM не обновляет кэш (H-5)
project: nexeloq
stage: 1
origin: agent
status: done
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

## Результат

Уже исправлено в #1251 (`invalidateQueries` по messages/conversations/inbox после ремонта) с регрессионным тестом `crm-history-repair-button.test.tsx`; на main тест зелёный. Новый код не потребовался.

Дымовая проверка прода 2026-12-22 19:36 UTC: api/web health = 8ba2a380f, содержит 4829d0779 (#1251); web открывается (HTTP 200). Данные на проде не создавались.
