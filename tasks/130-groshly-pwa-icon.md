---
id: 130
title: Groshly: иконка при установке на экран «Домой» (PWA)
project: groshly
stage: 1
status: in_progress
order: 5
depends: []
links: https://github.com/Matvey1347/Telegram-App/issues/370; R43 (запуск Groshly), R46 (иконки); найдено владельцем 2026-12-14
estimate: 3
origin: owner
---
Владелец установил Groshly как PWA с iPhone, и приложение появилось без иконки. По HTML groshly.nexeloq.com корневой layout отдаёт apple-touch-icon только как «прозрачный» PNG (`groshly-icon-transparent.png`), а ссылка на `manifest.webmanifest` в корневой странице не выводится (манифест живёт по пути `/manifest.webmanifest`, но на `/` и `/app` тегов нет, на `/login` есть только apple-touch-icon).

Сделать: на всех страницах Groshly отдавать `<link rel="manifest">` и непрозрачную квадратную `apple-touch-icon` 180x180 (iOS не любит прозрачность), без дублирования логики: один источник иконок рядом с `finance-brand-icon`. Добавить тест на метаданные layout.

Приёмка: открыть https://groshly.nexeloq.com в Safari на iPhone, «Поделиться → На экран Домой»: иконка и название «Groshly» отображаются сразу; Chrome на Android предлагает установку с иконкой. Проверка на проде главным business workspace владельца, тестовых данных не создавать.
