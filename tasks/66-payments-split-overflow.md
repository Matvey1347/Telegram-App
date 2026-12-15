---
id: 66
title: payments.ts: разрезать файл и отвечать 400 на переполнение суммы
project: nexeloq
stage: 1
origin: agent
status: in_progress
order: 41
depends: [3]
links: issue #373, остатки ревью PR #37 (R3b)
estimate: 2
---
Остатки Opus-ревью #37: (1) apps/api payments.ts (domains/growth ad sales) вырос до 530 строк, выше порога 500: вынести когерентную часть в отдельный файл, порог не поднимать, ARCHITECTURE baseline не расширять. (2) Сумма 1e35 проходит DTO, PostgreSQL падает numeric overflow, ответ PrismaClientKnownRequestError вместо 400: добавить верхнюю границу в fitsMoneyColumn/DTO и регрессию на PG. Запускать после мержа #37 и #26.
