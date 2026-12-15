---
id: 10
title: Автосбор инвайт-ссылок и их статистика
project: nexeloq
stage: 1
status: in_progress
order: 75
depends: [0]
links: PR #33, #24
estimate: 10
---
docs/ROADMAP.md, раздел 10.

Срез 2a (журнал вступлений/выходов по ссылке): разбор событий admin log и таблица
`TelegramInviteLinkMember` с расчётом процента отписок. Срез 2b: чтение admin log
из Telegram в синхронизации. Затем срез 3 (экран ссылок) и 4.

Стоимость (docs/runtime-cost-efficiency.md): запись пачки событий журнала — не более 5 запросов к БД
независимо от числа событий (ссылки, уже записанные вступления, открытые участники, один createMany и один
UPDATE ... FROM unnest). Чтение admin log (срез 2b) — один постраничный запрос на канал за запуск.
