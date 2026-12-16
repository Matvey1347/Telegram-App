---
id: 154
title: Деньги: блокировка member-finance через $queryRaw падает на void (выплата комиссии, распределение прибыли)
project: nexeloq
stage: 1
status: done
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

## Прогресс (2026-12-15)

- PR #482 влит (squash 76d15425, вне окна публикаций: 21:17 UTC), деплой Nexeloq API `07a1192c` SUCCESS; ревью другого провайдера (gpt-6.1-terra): две находки по тестам исправлены (ограниченное ожидание в PG-тесте, регрессия CRM).
- Регрессия на реальном PostgreSQL 17 падает без фикса (`Failed to deserialize column of type 'void'`) и проходит с ним; других `$queryRaw` + `pg_advisory_xact_lock` в `apps/` и `products/` нет.
- Логи нового деплоя: ошибок `void` нет (только SSL-предупреждения pg при старте).
- (Состояние до проверки в Test, см. запись «проверено» ниже: выплата и вложение комиссии уже проверены, не проверено только распределение прибыли.) Не проверено на проде: фактическая выплата комиссии и распределение прибыли. В тестовом workspace `Test` нет каналов, комиссий и участников для сценария (блокер задачи 158); данные рабочего workspace не трогались. Осталось: прогнать выплату и распределение в `Test` после появления тестовых данных и перевести в `done`.

проверено: 2026-12-15 UTC, версия Nexeloq API 2059d501, workspace `Test`. Данные с маркером ZZ-R158-MF: комиссия продавца 10% включена в настройках Test, счёт USD, сделка с продавцом-участником и размещением в «Test 2» на 100 USD, платёж 100 с распределением. `member-finance/:id` показал commissionEarned 10, payable 10. Выплата комиссии (`pay`) 6 и вложение комиссии (`invest-salary`) 4 прошли с 201, без ошибки `void`; после них commissionSettled 10, payable 0, вложений 4. Обе операции берут `lockMemberFinance`. Распределение прибыли (`distributeReinvestment`) через HTTP недоступно: в `member-finance.controller.ts` нет маршрута (метод вызывается только из сервиса и тестов), на проде не проверялось; покрыто регрессией на PostgreSQL из PR #482. Очистка через приложение: платёж по сделке, сделка, счёт (деактивирован) удалены, настройки комиссии возвращены (выключена, 0). Приложение не удаляет выплату комиссии и вложение: в `Test` остались 2 записи MemberCompensationSettlement (cmxpah70j00130ctd3wkakksy, cmxpah8kv00150ctd768mcf62), Investment cmxpah8i500140ctdlp39cbkn и расходная транзакция cmxpah6xx00120ctde4rpp4k4 (все ZZ-R158, только тестовый workspace).


проверено: 2026-12-16 UTC, версия Nexeloq API ce06ad7c4100eb0c0e8a7e13cfd6604a561b83a6 содержит коммит PR #482; preflight для одного приватного тестового канала пройден. Координатор принял проверку выплаты и вложения комиссии от 2026-12-15: обе операции берут lockMemberFinance и прошли без ошибки void. Распределение прибыли не имеет HTTP-маршрута и на проде не проверено; блокировка покрыта регрессией на PostgreSQL из PR #482. По сообщению координатора, четыре оставшиеся записи ZZ-R158 в Test удалены им напрямую из БД, после чего выплат и вложений в Test стало 0.
