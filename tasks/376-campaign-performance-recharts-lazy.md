---
id: 376
title: Web: ленивый импорт recharts в campaign-performance-cell (H-2)
project: nexeloq
stage: 1
origin: agent
status: accepting
order: 376
depends: []
links: задача 356; аудит 2026-12-20: frontend H-2
estimate: 2
---

# Web: ленивый импорт recharts в campaign-performance-cell (H-2)

## Что сделать

`campaign-performance-cell.tsx:4` статически импортирует `recharts`; `campaigns-table.tsx` тянет ячейку без `dynamic`/`lazy` (подтверждено чтением). Измерить вес чанка анализатором бандла, вынести спарклайн в `next/dynamic` с `ssr:false`.

## Регрессионный тест

Тест рендера ячейки без графика/с графиком; замер размера первого чанка страницы кампаний до и после в PR.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first; записей на проде нет.

## Рамки

Один PR до 300 рукописных строк, регрессионный тест обязателен.
