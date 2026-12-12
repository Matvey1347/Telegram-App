---
id: 84
title: Jest API иногда падает с SIGSEGV (код 139), runInBand всегда
project: nexeloq
stage: 1
origin: agent
status: accepting
order: 7
depends: []
links: PR #89
estimate: 3
---
`pnpm --filter api test -- --runInBand` падает с кодом 139 без сводки; в шардированном прогоне воркер изредка падает с SIGSEGV, один набор не досчитан. Найти причину (тяжёлый нативный модуль, лимит памяти, версия Node, конкретный spec, например CRM DTO), устранить или изолировать, чтобы AGENTS.md-команда `pnpm --filter api test -- --runInBand` проходила стабильно. Это тратит токены на повторные прогоны у каждого исполнителя. Результат: причина, исправление, три чистых прогона подряд.
