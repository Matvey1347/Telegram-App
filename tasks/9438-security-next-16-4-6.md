---
id: 9438
title: Security: обновить Next.js до 16.4.6 (предупреждение Security Insight)
project: nexeloq
stage: 2
origin: owner
status: done
order: 9438
depends: []
links: чат владельца 2026-12-21
estimate: 1
---

# Next.js до безопасной версии

## Что сделать

Dev-оверлей Next.js показывает «Security Insight: Next.js 16.4.1 имеет известную уязвимость». Обновить `next` и `eslint-config-next` в `apps/web`,
`apps/standalone/finance/web`, `products/finance` и корне до 16.4.6 (патч той же минорной ветки), обновить `pnpm-lock.yaml`.

## Регрессионный тест

Существующие проверки: typecheck веба и финансов, vitest, сборка в CI (`pnpm install --frozen-lockfile`).

## Приёмка

Локально: dev-сервер веба стартует, в оверлее нет Security Insight; CI зелёный.

## Рамки

Один PR, только версии и lockfile.

проверено: 2026-12-22 15:12 UTC, версия e0af4f3e4dabba3339debc5618db741ebf754f68, дымовая проверка: api, web и Groshly health отдают эту версию, она содержит 973a25fec (PR #1246); www.nexeloq.com, /login и groshly.nexeloq.com отвечают 200; данные на проде не создавались.
