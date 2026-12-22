---
id: 1427
title: Schedule a reviewed AI Posting draft in an exact Bot API slot
project: nexeloq
stage: 1
status: done
order: 1427
links: https://github.com/Matvey1347/Telegram-App/issues/1427
origin: owner
estimate: 2
---

Schedule the reviewed draft and revision in its assigned Kyiv CONTENT slot. Verify that only one concurrent request wins, invalid or protected requests leave the draft intact, and the due worker records one Bot API ACK.

проверено: 2026-12-22 UTC, версия 83de6a364adb634f1741fa91ae8ec87f53ece09d, workspace Test под Test Agent через API, канал «Test 2», маркер ZZ-1427-20261222, расписание cmxyh34cv00140cqggs2tdvr7, черновики cmxyh37bo00180cqgfy0auo6s / cmxyh38yf001a0cqgmdzdb2h6 / cmxyh3akx001c0cqgoa2x6lzt. Отклонены с неизменным черновиком: устаревшая ревизия, другое время, AD-слот, время без смещения, без ревизии, бот не админ (канал «Test Hi Bot»), календарь Europe/Warsaw. Из двух одновременных запросов выиграл один (SCHEDULED / LOCAL / botOnly), второй и его повтор получили SLOT_OCCUPIED; уже запланированные посты отклонены. Воркер опубликовал один раз в 09:14:03 UTC через системного бота (message ID 116; журнал в БД напрямую не читался). Очистка: сообщение 116 удалено через Bot API, посты и расписания (включая cmxyh1w17000c0cqgu0qkdqt6 с тремя черновиками в «Test Hi Bot») удалены через приложение, повторное чтение их не находит. Часовой пояс Test на время проверки менялся на Europe/Kyiv и возвращён в Europe/Warsaw: точный слот принимается только когда календарь workspace совпадает с Киевом по времени.
