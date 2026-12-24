---
id: 56
title: Evals для AI-функций и агентов
project: nexeloq
stage: 3
status: done
order: 102
depends: [9]
links: 
estimate: 6
---
Набор кейсов на каждую AI-функцию и агента: какой инструмент должен вызваться, что обязано быть в ответе, чего быть не должно; LLM-судья на дешёвой модели только когда детерминированные проверки прошли. Прогон при любой смене промпта, инструмента или модели и в CI; падение доли прошедших кейсов блокирует мерж. Источник: курс AI Engineering (youtu.be/qxjRBj0MZaQ), выводы в docs/agents/AI_ENGINEERING_NOTES.md.

Срез 1 (PR #882): каркас, кейсы AgentToolRunner и Sales copilot, порог в jest CI.
Срез 2 (осталось): кейсы на AI Posting, lead qualification, image search; реальные записанные ответы модели вместо статичной фикстуры copilot; подключение дешёвого судьи.

проверено: 2026-12-20 UTC, срез 1 (PR #882). API 99fef0e2b23ac9ad9645e8e223379a0460f51af2, Nexeloq 31dfcab8331ab3ff22a9f6913b45bd4a49e527d9, Groshly 40088371285c268af2b8fe51191e63119ec5660a. Все три health вернули ok, коммит 85d032a43 входит в каждый деплой. Главные страницы Nexeloq и Groshly открылись с HTTP 200.
