---
id: 154
title: Деньги: блокировка member-finance через $queryRaw падает на void (выплата комиссии, распределение прибыли)
project: nexeloq
stage: 1
status: in_progress
order: 2
depends: []
links: issue #481, PR #482; находка из задачи 144 (PR #464); apps/api/src/prisma/postgres-advisory-lock.ts
origin: agent
estimate: 2
---
Critical по деньгам. `MemberFinanceService.lockMemberFinance` (`apps/api/src/domains/finance/member-finance/member-finance.service.ts`) берёт `pg_advisory_xact_lock` через `tx.$queryRaw`. Функция возвращает PostgreSQL `void`, который Prisma в `$queryRaw` не декодирует: на локальном PostgreSQL 17 с текущим клиентом (Prisma 7, адаптер PrismaPg) вызов падает с «Failed to deserialize column of type 'void'». Блокировку берут четыре операции сервиса, среди них `payCommission` и распределение прибыли (`ReinvestmentDistribution`), значит на проде они, вероятно, падают до первой записи. Тесты сервиса этого не видят: Prisma там заменён фейком. Общий помощник `acquirePostgresTransactionLock` (`apps/api/src/prisma/postgres-advisory-lock.ts`) как раз использует `$executeRaw` по этой причине. Тот же приём `$queryRaw` + `pg_advisory_xact_lock` есть в `telegram-ad-sales-crm-tasks.service.ts` (блокировка ручной операции).

Сделать:

1. Подтвердить на проде без записи денег: логи Railway по этим эндпоинтам и история `MemberCompensationSettlement`, `ReinvestmentDistribution` (одно распределение существует, значит выяснить, когда и на каком клиенте оно прошло).
2. Заменить вызов в `lockMemberFinance` на `acquirePostgresTransactionLock(tx, `member-finance:${workspaceId}`)`. Ключ менять нельзя: тот же ключ держит смена валюты сделки (задача 144), иначе гонка с распределением и выплатой комиссии вернётся. То же исправление в `telegram-ad-sales-crm-tasks.service.ts`.
3. Регрессионный тест на настоящем PostgreSQL (не на фейке): блокировка берётся, две параллельные операции одного пространства идут по очереди.
4. Поиском по `pg_advisory` убедиться, что других вызовов через `$queryRaw` не осталось.

Приёмка: на тестовом пространстве выплата комиссии и распределение прибыли на тестовых данных с уникальной меткой проходят без ошибки; созданные записи удалить через приложение.
