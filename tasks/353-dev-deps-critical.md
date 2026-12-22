---
id: 353
title: Зависимости разработки: critical-группы (security-02)
project: nexeloq
stage: 1
origin: agent
status: done
order: 353
depends: [351]
links: аудит 2026-12-20: docs/audits/2026-12-20-security.md security-02
estimate: 3
---

# Зависимости разработки: critical-группы (security-02)

## Находка

- security-02 (medium, security): пять дополнительных critical GHSA только в development (`pnpm-lock.yaml:4005`, `:5891`, `:6165`).

## Что исправить

- Обновить инструменты группами по прямому родителю, до 80 рукописных строк на PR; убедиться, что production-выборка не расширилась.

## Регрессионный тест

- Чистая установка с `--frozen-lockfile`, запуск инструмента в CI, сравнение обеих выборок после обновления.

## Приёмка

Локально по ENGINEERING_RULES#acceptance-local-first: Docker PostgreSQL `localhost:5433`, бейдж LOCAL DATABASE, уникальные порты, записи с уникальным маркером, ID записаны и удалены, отсутствие проверено. Локально: `pnpm install --frozen-lockfile`, lint/build/test по затронутому инструменту, сравнение выборок. После мержа только дешёвая проверка прода: `version` из `/api/health` содержит коммит PR, приложение открывается; записи на проде только в workspace Test под Test Agent, если они вообще нужны.

## Рамки

Один PR до 300 рукописных строк, ветка от свежего `main`, регрессионный тест обязателен, сценарий приёмки в PR. Секреты не печатать; тесты на проде только в workspace Test под Test Agent с уникальным маркером и удалением созданного.

## Прогресс

- Срез 1: handlebars 4.7.10 и vite 7.3.8 через pnpm overrides (4 GHSA critical закрыты; dev critical 6 -> 2, prod critical 0, prod-выборка не расширилась).
- Срез 2: vitest 4 во всех трёх воркспейсах удаляет уязвимый tinypool; полный audit: critical 2 → 0, production-граф не изменился. После деплоя проверяющий подтверждает smoke и закрывает задачу.
- 2026-12-22, дымовая проверка прода: PASS. Деплой API/web a76d70ed и Groshly 9aa75d05 содержат 8eb9027e (срез 1) и 9aa75d05 (срез 2); nexeloq.com, /login и groshly.nexeloq.com отвечают 200. Данные не создавались.
