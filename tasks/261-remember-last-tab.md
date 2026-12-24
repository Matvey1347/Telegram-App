---
id: 261
title: Запоминать выбранную вкладку (CRM, Реклама) в cookie на устройстве
project: nexeloq
stage: 1
status: done
order: 261
depends: []
origin: owner
estimate: 1
---
Запрос владельца 2026-12-17: помнить, на какой вкладке был (CRM, Реклама), локально в cookie, на каждом устройстве своё.

Сделано: единый хук `useRememberedTab` (`apps/web/src/hooks/use-remembered-tab.ts`) + cookie-слой `lib/remembered-tab-cookie.ts` (`rtab_<scope>_<workspaceId>`, Path=/, SameSite=Lax, Max-Age 1 год, только id вкладки из белого списка). Приоритет: явный параметр URL > cookie > default; недопустимое значение игнорируется; SSR/гидрация отдают default, cookie применяется на клиенте после появления workspaceId.

Разделы: Реклама (Кампании/Гипотезы/Промо/Взаимопиар), подвкладки Промо (Active/Client/Archive), подвкладки ВП (Черновики/Активные/Запланированные/Завершённые, отдельно по виду), CRM (Входящие/Лиды/Клиенты/Сделки/Календарь; ссылка CRM в сайдбаре ведёт на запомненную вкладку; Аналитика и Настройки не запоминаются).

Не вошло (отдельные задачи): Telegram-каналы (`usePersistedRouteTab`, localStorage), PWA-навигация CRM, остальные страницы с табами.

Приёмка (локально): в Рекламе открыть Промо → Archive, уйти в другой раздел и вернуться через сайдбар — открывается Промо/Archive; в другом workspace — по умолчанию; в CRM открыть Сделки, уйти и нажать CRM в сайдбаре — Сделки; ссылка с `?section=hypotheses` открывает Гипотезы независимо от cookie.

Follow-up (однострочно через `useRememberedTab`): вкладки Telegram-каналов (сейчас localStorage `usePersistedRouteTab`), PWA-навигация CRM, AI Posting, реклама ботов (bot-ads-section), account-workspace, workspace-member-finance.

проверено: 2026-12-18 UTC, версия dc59427cc1138b9ff28e0c6d000300ea851be939, на проде (рабочая область владельца, только чтение, тестовых данных не создавалось): Реклама Промо→Archive → уход в Ресурсы → сайдбар «Реклама» открывает Промо/Archive (cookie rtab_ads-section/rtab_ads-promo-library); CRM Календарь → уход → сайдбар CRM ведёт на /ad-sales/calendar; `?section=hypotheses` открывает Гипотезы при cookie promo; при загрузке cookie применяется (Взаимопиар/Запланированные). Не проверено: «другой workspace — по умолчанию» (нет второго workspace в сессии), покрыто юнит-тестами. Cookie возвращены в исходные значения.
