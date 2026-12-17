---
id: 266
title: Выделить вычисление baseline аналитики поступлений
project: nexeloq
stage: 1
origin: owner
status: queued
order: 10040
depends: [263]
links: docs/agents/REFACTOR_PROGRAM.md
estimate: 3
---
В `ad-campaign-admission-analytics.service.ts` проверить возможность механически выделить вычисление `buildBaseline` с чистыми зависимостями внутри домена; не менять запросы, очередность, транзакции или публикацию. Если безопасный шов не помещается в один PR ≲300 handwritten строк, перенарезать задачу до изменений. До и после прогнать service и performance specs, дополнить характеристиками baseline при отсутствии данных и границах окон. Приёмка локально: одинаковые входные снимки дают те же baseline и точки аналитики, без дополнительных запросов. При любом касании планирования, транспорта или claims — полный набор `PUBLICATION_RELIABILITY.md` до и после и запрет мержа ±30 минут от публикации. Issue, PR, независимое ревью.
