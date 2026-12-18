---
id: 58
title: MCP-сервер Nexeloq для агентов (только чтение)
project: nexeloq
stage: 3
status: accepting
order: 107
depends: [9]
links: 
estimate: 5
---
Инструменты продукта (каналы, публикации, кампании, сделки, метрики) через MCP только на чтение и с изоляцией workspace, чтобы агенты продукта и агенты разработки получали данные одинаково, без прямого SQL. Запись только через обычные сервисы. Источник: курс AI Engineering (youtu.be/qxjRBj0MZaQ), выводы в docs/agents/AI_ENGINEERING_NOTES.md.

Срез 1 влит (#886): ядро McpReadonlyServer (read-only имена, workspace из сессии). Осталось: транспорт и авторизация, инструменты каналов, публикаций, кампаний, сделок, метрик поверх сервисов.
