---
id: 9991
title: "Мастер продажи рекламы: лишние «Created successfully.» и «4 подписчиков»"
project: nexeloq
stage: 2
status: queued
order: 9991
depends: []
origin: agent
estimate: 1
---
Найдено на проде при проверке 9818 (версия 7d97a0ae5).

- На шаге «Когда и на сколько?» копятся английские уведомления «Created successfully.», хотя ничего не создано
  (на снимке пять сразу). Вероятная причина по коду: `postsUnderTops` в `telegram-publication-schedules-api.ts`
  читает данные через POST без `silentFeedbackConfig`, а соседний `quotes/preview` его передаёт.
- В списке каналов «4 подписчиков» вместо «4 подписчика»: у `newSale.subscribers` одна форма числа.

Приёмка: в `/new/ad-sales/sales?create-new=sale` сменить день и время несколько раз, уведомлений нет;
у канала с 4 подписчиками написано «4 подписчика», с 5 «5 подписчиков». Регрессионный тест на оба случая.
