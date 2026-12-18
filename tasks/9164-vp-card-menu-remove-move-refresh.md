---
id: 9164
title: ВП: убрать «Move publication time» и «Refresh invite-link data» из меню карточки
project: nexeloq
stage: 1
status: done
order: 9164
depends: [1]
links: R255; запрос владельца 2026-12-17
origin: owner
estimate: 1
---

Перенос времени ВП делается в модалке Edit promotion; ссылки обновляются автоматически
(вступления приходят событиями Telegram, пик заявок считает сервер), отдельные кнопки не нужны.
Удалены: два пункта меню карточки ВП, модалка переноса, хелперы, клиент `refreshInviteLinkData`/`movePublicationTimes` для планов и их тесты.
Серверные endpoints (`PATCH .../publications/:id/times`, `POST .../refresh-invite-links`) оставлены: отдельная задача, если владелец захочет их убрать.
Меню папки ВП и рекламных кампаний не тронуты.

проверено: 2026-12-18 UTC, версия api 9159e45bd (web 5416c7c1c), оба содержат код #800 (8d78f930f); на проде в меню карточки ВП (Test workspace, План 18/12) только «Edit promotion», «Send confirmation to bot», «Delete» — «Move publication time» и «Refresh invite-link data» нет; тестовые данные не создавались.
