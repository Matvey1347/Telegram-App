---
id: 9337
title: Cross-promotion plans: CrossPromotionPlanHistoryService (STRUCT-13)
project: nexeloq
stage: 2
status: done
order: 12080
depends: [9296]
links: docs/audits/2026-12-20-structure.md STRUCT-13
origin: agent
estimate: 3
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-13. Файлы: apps/api/src/domains/growth/cross-promotion-plans/cross-promotion-plans.service.ts:428,667.

Шаг: Orchestration mergeHistorical в `CrossPromotionPlanHistoryService`, делегирующий фасад, workspace и транзакционные границы сохранить.

Тесты до/после: Baseline из первого шага + PUBLICATION_RELIABILITY.md (claims) до и после.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Требует PUBLICATION_RELIABILITY gate: регрессии до и после из docs/telegram/PUBLICATION_RELIABILITY.md (per-post atomic claim, неизвестный исход, retry, дедлайны). Задача в самом конце очереди; публикационную линию не блокировать и не замедлять.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

## Как проверено (2026-12-22, PR #1631)

- PUBLICATION_RELIABILITY до и после переноса зелёный; CI 7/7; ревью Codex без жёстких нарушений.
- Локально на одноразовой PostgreSQL: два плана ZZ-9337-20261222 объединились в один, чужой workspace получил отказ, БД удалена.
- Осталось: дымовая проверка прода после деплоя, затем `done`.

проверено: 2026-12-22 UTC, версия a2a6013dd2cc913b05c4bc491a445fa202f2ecde, на проде в workspace Test (Test Agent) два прошедших черновика ZZ-9337-20261222 объединены в один COMPLETED (дата ранней, обе публикации), объединение с собой — 400, с неизвестным ID — 404; планы удалены (cmxz4hspw001i0cphhnhd7l4h, cmxz4hulq001k0cphnwqrd9ba), в списке их нет. Чужой workspace на проде не проверялся (проверен локально в PR #1631).
