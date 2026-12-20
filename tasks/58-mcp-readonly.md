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

Срез 2: реестр инструментов `registerMcpReadTools` (каналы, кампании, сделки; limit ≤100, workspace только из сессии) с портами McpReaders. Осталось: адаптеры McpReaders поверх сервисов, HTTP-транспорт и авторизация, инструменты публикаций и метрик.

Срез 3: адаптеры `McpReadersService` (каналы, кампании, сделки; фильтр по workspace, take, без секретных полей) и HTTP-вход `POST /operations/ai/mcp` (JwtAuthGuard + `operations.manageAi`, workspace из сессии). Осталось: инструменты публикаций и метрик, токен для агентов разработки (не пользовательский JWT).

Срез 4: инструменты `list_publications` (без названия, текста поста и ошибок) и `list_channel_metrics` (дневные метрики каналов workspace). Осталось: токен для агентов разработки (не пользовательский JWT).

Срез 5: `POST /operations/ai/mcp-agent` для агентов разработки: статический Bearer-токен `MCP_AGENT_TOKEN` (≥16 символов, сравнение через sha256+timingSafeEqual) и единственный workspace `MCP_AGENT_WORKSPACE_ID` только из env; без обоих переменных вход закрыт (401). Те же пять read-инструментов. Осталось: выдать токен в Railway и подключить агентов (ops).
