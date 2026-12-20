---
id: 9318
title: Channels module: CatalogModule (STRUCT-23)
project: nexeloq
stage: 2
status: backlog
order: 11030
depends: []
links: docs/audits/2026-12-20-structure.md STRUCT-23
origin: agent
estimate: 2
---
Рефакторинг из docs/audits/2026-12-20-structure.md, STRUCT-23. Файлы: apps/api/src/domains/telegram/telegram-channels/telegram-channels.module.ts:1,372.

Шаг: После инвентаризации DI-графа выделить TelegramChannelCatalogModule с экспортами; providers не копировать. Аудит рекомендует отложить: перед стартом доказать потребность (боль сопровождения, конкретный потребитель); иначе закрыть как не нужное.

Тесты до/после: Nest module compilation, provider identity, циклы forwardRef, smoke каталога.

Один PR ≤300 handwritten строк, поведение не меняется, тест до и после, регрессионный тест; сначала characterization test, потом перенос (tdd).


Статус backlog: диспетчер не запускает; перевести в queued только после доказанной потребности.

Приёмка: поведение и публичные экспорты неизменны, все тесты затронутой области зелёные, `pnpm architecture:check` проходит, файл-источник стал меньше без новых файлов >400 строк; для UI — мобильная вёрстка ~390px, ru/en.
