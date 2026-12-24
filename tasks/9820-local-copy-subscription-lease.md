---
id: 9820
title: "Копия прода для локального стенда снова собирается"
project: nexeloq
stage: 1
status: in_progress
order: 9820
depends: []
links:
origin: agent
estimate: 1
---
Копия прода падала на очистке секретов: `value too long for type character varying(36)`. Заглушка секрета длиннее поля `AiSubscriptionLease.token`. Строки этой таблицы живут только во время вызова AI, локально не нужны: теперь удаляются до общей очистки.

Приёмка: копия прода в отдельную локальную базу (`NEXELOQ_LOCAL_DATABASE_NAME`) доходит до конца, проверка на остатки секретов проходит.
