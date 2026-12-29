---
id: 9840
title: "Копия прода для локального стенда снова собирается"
project: nexeloq
stage: 1
status: done
order: 9840
depends: []
links:
origin: agent
estimate: 1
---
Копия прода падала на очистке секретов: `value too long for type character varying(36)`. Заглушка секрета длиннее поля `AiSubscriptionLease.token`. Строки этой таблицы живут только во время вызова AI, локально не нужны: теперь удаляются до общей очистки.

Приёмка: копия прода в отдельную локальную базу (`NEXELOQ_LOCAL_DATABASE_NAME`) доходит до конца, проверка на остатки секретов проходит.

Проверено локально 2026-12-24: полная копия прода в `ai_posting_t9840` (`NEXELOQ_LOCAL_DATABASE_NAME`) завершилась (`snapshot ready in 145s`), проверка остатков секретов прошла, `AiSubscriptionLease` пуста. `dev-ai-posting-sanitize.test.mjs` 7/7.

проверено: 2026-12-25, дымовая проверка прода. API 0793a75b4e9796064414be3f8ea5a219aad336e1, web и Groshly 4f431834082ebd1b46959823b12c517c220bece7: обе версии содержат 603e285f8 (PR #2105, слияние dd56e2d40). Health всех трёх 200, главные страницы и вход Nexeloq и Groshly отвечают 200. Данные на проде не создавались.
