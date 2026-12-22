---
id: 9288
title: Toast: mapOperationToastItems — шаг 1 (STRUCT-26)
project: nexeloq
stage: 2
status: done
order: 10190
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-26
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-26. Файлы: apps/web/src/providers/toast-provider.tsx:268,306.

Шаг: Вынести чистый `mapOperationToastItems`; `ToastProvider`, `ToastStack` и публичные hooks сохранить.

Тесты до/после: До и после: дедупликация, dismiss timers, отмена операции, прогресс, unmount.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.

проверено: 2026-12-22 UTC, прод `/api/health` версия 0a0647f856eb25c2656d9b2ae515e275b2d7b931 содержит d6306f425 (#1409) и 2ddc73559 (#1454); `www.nexeloq.com` `/` и `/login` отвечают 200. `vitest src/providers` 11 файлов / 118 тестов зелёные, `pnpm architecture:check` и `tsc --noEmit` проходят, `toast-provider.tsx` 570 → 422 строк. Локальный E2E (изолированный `next dev` на свободном порту, синтетические операции с прогрессом, без API, БД и прод-записей) в Chrome 390px, ru и en: порядок A/B/C стабилен при обновлении прогресса (3/4, 7/10), нет горизонтального переполнения, отмена, ручное закрытие и автозакрытие (успех ~3.3 с, ошибка ~5–6 с) работают, подписи кнопок локализованы. Тестовые данные на проде не создавались.
