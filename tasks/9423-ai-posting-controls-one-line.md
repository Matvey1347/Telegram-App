---
id: 9423
title: AI Posting: кнопки «Сгенерировать» и «Очистить» в одну линию
project: nexeloq
stage: 1
origin: owner
status: in_progress
order: 9423
depends: []
links: чат владельца 2026-12-20
estimate: 1
---

# Кнопки «Сгенерировать» и «Очистить» в одну линию

## Что сделать

В карточке «Тестирование AI Posting» поле «Число постов», «Сгенерировать» и «Очистить» стоят в одной строке без переноса
даже на узкой карточке (компактные отступы кнопок, поле 64 px).

## Регрессионный тест

`ai-posting-test-console.test.tsx`: «keeps the generate and clear buttons on one non-wrapping row».

## Приёмка

Локально: открыть AI Posting канала с историей, кнопки в одной линии при ширине карточки около 330 px.

## Рамки

Один PR, только веб.
