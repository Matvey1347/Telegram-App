---
id: 58
title: MCP-сервер Nexeloq для агентов (только чтение)
project: nexeloq
stage: 3
status: queued
order: 107
depends: [9]
links: 
estimate: 5
---
Инструменты продукта (каналы, публикации, кампании, сделки, метрики) через MCP только на чтение и с изоляцией workspace, чтобы агенты продукта и агенты разработки получали данные одинаково, без прямого SQL. Запись только через обычные сервисы. Источник: курс AI Engineering (youtu.be/qxjRBj0MZaQ), выводы в docs/agents/AI_ENGINEERING_NOTES.md.

Срез 2: реестр инструментов `registerMcpReadTools` (каналы, кампании, сделки; limit ≤100, workspace только из сессии) с портами McpReaders. Осталось: адаптеры McpReaders поверх сервисов, HTTP-транспорт и авторизация, инструменты публикаций и метрик.
