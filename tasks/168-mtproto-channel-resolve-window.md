---
id: 168
title: MTProto: поиск канала по id при публикации смотрит ту же широкую выборку диалогов (1000), не 200-300
project: nexeloq
stage: 1
status: done
order: 0
depends: [164]
links: R158, R164; apps/api/src/telegram/shared/mtproto/telegram-dialog-scan-limit.ts
origin: agent
estimate: 1
---
Найдено при приёмке R158 в workspace Test: каналы, импортированные без сохранённого ключа доступа, не публиковались («Could not resolve the Telegram channel for this connected account»), потому что поиск канала по id смотрел только 300 последних диалогов. Одна константа TELEGRAM_DIALOG_SCAN_LIMIT (1000) теперь общая для синка и поиска канала. Регресс-тест: поиск идёт широким окном.

Приёмка: в Test публикация поста в «Test Hi Bot» и «Test 2» проходит и удаляется.

проверено: 2026-12-16 UTC, версия ce06ad7c4100eb0c0e8a7e13cfd6604a561b83a6, в Test опубликован пост в «Test 2», запись удалена через приложение и после обновления отсутствует (счётчик 51→50). Сообщение ID 86 осталось в Telegram: требуется ручная очистка владельцем. По решению координатора «Test Hi Bot» сознательно не проверялся.
