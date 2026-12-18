---
id: 56
title: Evals для AI-функций и агентов
project: nexeloq
stage: 3
status: in_progress
order: 102
depends: [9]
links: 
estimate: 6
---
Набор кейсов на каждую AI-функцию и агента: какой инструмент должен вызваться, что обязано быть в ответе, чего быть не должно; LLM-судья на дешёвой модели только когда детерминированные проверки прошли. Прогон при любой смене промпта, инструмента или модели и в CI; падение доли прошедших кейсов блокирует мерж. Источник: курс AI Engineering (youtu.be/qxjRBj0MZaQ), выводы в docs/agents/AI_ENGINEERING_NOTES.md.

Срез 1 (PR #882): каркас, кейсы AgentToolRunner и Sales copilot, порог в jest CI.
Срез 2 (осталось): кейсы на AI Posting, lead qualification, image search; реальные записанные ответы модели вместо статичной фикстуры copilot; подключение дешёвого судьи.
