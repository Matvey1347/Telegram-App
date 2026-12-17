---
id: 243
title: Пробный маршрут на gpt-6.3-astra для нескольких задач с замером расхода
project: nexeloq
stage: 1
status: accepting
order: 243
depends: []
links: tools/agents/delegate.mjs, tools/agents/limits-policy.mjs, docs/agents/MULTI_AGENT.md
origin: owner
estimate: 3
---
Владелец (2026-12-16): попробовать `gpt-6.3-astra` (провайдер `codex_c9c70ba7-d7aa-47ac-bc81-af2b0333728e`, эффорты low…ultra, по умолчанию medium) в нескольких задачах, чтобы понять, насколько она мощная и сколько стоит. Недельный лимит Codex Pro почти выбран (осталось ~18% на 16.12): резерв 12% не трогать, пробный маршрут разрешён, пока свободно не меньше 15%.

Сделать в `tools/agents/delegate.mjs`:
- В `~/.config/nexeloq-agents/config.json` ключ `astraTrial`: `{ "enabled": true, "model": "gpt-6.3-astra", "effort": "medium", "tiers": ["complex","critical"], "maxStartsPerDay": 3, "minFreeWeeklyPct": 15 }`. Если включено и для tier есть место (счётчик стартов за сутки в `delegate-state.json`) и свободный недельный лимит Pro не ниже `minFreeWeeklyPct` по живому чтению (`readCodexQuota`), первым кандидатом ставить `gpt-6.3-astra`; иначе обычный маршрут.
- В названии/метаданных сессии пометить модель, чтобы отчёт по моделям (`usage-collect`, `pricing.mjs`) разделял Astra и Terra. Добавить цену/оценку Astra в `pricing.mjs` (взять из документации OpenAI; неизвестную пометить `unknown`, не выдумывать).
- Тесты `delegate-routing.test.mjs`: выключено — маршрут прежний; включено и лимит достаточен — Astra первой; лимит ниже порога или счётчик исчерпан — Terra; не Pro-инстанс — Astra не используется.
- Документация `docs/agents/MULTI_AGENT.md`: раздел «Пробный маршрут Astra», как включить/выключить, где смотреть расход.

Приёмка локально: `node --test tools/agents/delegate-routing.test.mjs tools/agents/delegate.test.mjs`; `node tools/agents/delegate.mjs run --tier complex --dry-run ...` с включённым `astraTrial` печатает Astra первой, с выключенным Terra. Прод не затрагивается.

## Результат (2026-12-17)
Реализовано в PR #722 (маршрут, лимит стартов, живая квота, метка модели в названии сессии, Astra `unknown` в `pricing.mjs`, раздел «Пробный маршрут Astra» в MULTI_AGENT.md, тесты в `delegate-routing.test.mjs`). Проверено: `node --test tools/agents/delegate-routing.test.mjs tools/agents/delegate.test.mjs` — 15 pass. Прод не затрагивается; дымовая проверка — у проверяющего.
