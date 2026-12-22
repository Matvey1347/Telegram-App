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

проверено: 2026-12-22, версия a1c881c458a03a7d7b4f47119128fc5208cc2d6d, прод API, workspace Test, канал «Test 2» (пояс Test на время проверки Europe/Kyiv, возвращён Europe/Warsaw). Отклонены с нетронутым черновиком: без слота, без updatedAt, устаревший updatedAt, чужое время, прошлое, время без смещения, AD-слот, неназначенный слот, занятый слот; повторная постановка уже запланированного поста отклонена (404) без изменений. Из трёх одновременных запросов (два на один черновик, один на другой) выиграл один (201), остальные TELEGRAM_PUBLICATION_SLOT_OCCUPIED. Пост вышел в 11:47 UTC через системного бота: PUBLISHED, один message id (117), deliveryAttemptCount 1 (журнал отправок напрямую не читался). Посты, расписание и сообщение 117 удалены. Остальные защищённые состояния (рекламная связь, native recovery, журнал отправки) на проде не воспроизводились. В «Test Hi Bot» системный бот не администратор: постановка отклоняется с понятной ошибкой.
