---
id: 9551
title: "Проверка прав ботов до публикации запускается с опозданием"
project: nexeloq
stage: 1
status: queued
order: 9551
depends: [9163]
links: "Issue #1872"
origin: agent
estimate: 3
---
Подробности и предположение о причине — в issue #1872. Причина не доказана: сначала
подтвердить по `ScheduledTaskConfig` и `ScheduledTaskRun`.

Ожидалось: проверка прав не зависит от застрявшего отчёта о просроченных постах и
запускается в свой срок.

Публикацию не задерживать; изменения расписания прогоняют регрессии из
`docs/telegram/PUBLICATION_RELIABILITY.md`.
