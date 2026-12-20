---
id: 9317
title: Modal: useModalDismissal (STRUCT-11)
project: nexeloq
stage: 2
status: backlog
order: 11020
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-11
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-11. Файлы: apps/web/src/components/ui/modal.tsx:23,65,79,136.

Шаг: Выделить `useModalDismissal` (keyboard/background); Modal и OverlayPortalContext остаются единственными точками входа. Аудит рекомендует отложить: перед стартом доказать потребность (боль сопровождения, конкретный потребитель); иначе закрыть как не нужное.

Тесты до/после: modal-background-close, modal-loading, modal-height, focus/escape, вложенные порталы до/после; риск accessibility.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Статус backlog: диспетчер не запускает; перевести в queued только после доказанной потребности.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.
