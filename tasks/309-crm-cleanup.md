---
id: 309
title: CRM: убрать Аналитику, Календарь, Add client и подпись под заголовком
project: nexeloq
stage: 1
status: accepting
order: 309
depends: []
links: слова владельца 2026-12-19; соседняя 310 (перенос «Поиск рекламодателей»)
origin: owner
estimate: 2
---

В CRM остаются вкладки «Входящие», «Клиенты», «Сделки» (+ Поиск рекламодателей до задачи 310). Убраны вкладки «Календарь» и «Аналитика», кнопка «Add client» (и её диалог), подпись под заголовком «Клиенты». `/ad-sales/calendar` и `/ad-sales/analytics` редиректят на `/ad-sales/sales` (next.config), ссылки на них из дашборда и карточки канала убраны/переведены; календарь убран из запоминаемых вкладок. Данные и API (включая аналитику CRM) не тронуты.

Приёмка: в навигации CRM нет «Календарь» и «Аналитика»; на странице «Клиенты» нет кнопки «Add client» и подписи; старые URL ведут на «Сделки».

проверено: 2026-12-20 UTC, версия b00175a88ad65a5e79421b3cc1404968de33a433 (web), прод Nexeloq под Test/Agent Test: меню CRM = Inbox, Lead Discovery, Clients, Deals (без Calendar/Analytics); на «Клиенты» нет кнопки Add client и подписи под заголовком; /ad-sales/calendar и /ad-sales/analytics дают 307 на /ad-sales/sales («Deals»). Тестовые данные не создавались.
