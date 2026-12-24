---
id: 58
title: MCP-сервер Nexeloq для агентов (только чтение)
project: nexeloq
stage: 3
status: done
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

## Приёмка — 2026-12-20

На проде API: 9cddd5fc16885cb88495f2ecc705901e21231f0c содержит срезы MCP до PR #1045; endpoint mcp-agent без авторизации отвечает 401. Локально прошли тесты MCP readers, read-only инструментов и HTTP-контроллеров, включая конфигурацию агентского доступа. Реальный агентский токен и подключение к продовому workspace не проверялись; выдача токена и подключение агентов остаются операционной задачей.

проверено: 2026-12-20 UTC, версия aba3ede07b535ccc4446708a71c790983fc7fd40 (содержит #1045), прод API: /operations/ai/mcp и /mcp-agent без токена и с неверным токеном дают 401; вход Test Agent в workspace Test, `POST /operations/ai/mcp` initialize и tools/list (5 инструментов), tools/call list_channels, list_publications, list_channel_metrics, list_deals, list_ad_campaigns возвращают только данные Test (Test Hi Bot, Test 2), без секретов, публикации без названия и текста; данных не создавалось. Реальный MCP_AGENT_TOKEN не выдан (ops), агентский вход проверен только как закрытый.
