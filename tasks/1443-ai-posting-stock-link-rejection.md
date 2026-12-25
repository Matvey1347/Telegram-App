---
id: 1443
title: Продолжить планирование из запаса после отказа по внутренней ссылке
project: nexeloq
stage: 1
status: done
order: 1443
depends: []
links: https://github.com/Matvey1347/Telegram-App/issues/1443
origin: agent
estimate: 1
---

A draft linking to a managed post with an unconfirmed Telegram identity can stop a Bot API stock-only run despite compatible stock. Keep the link guard and try the next compatible draft in the same slot after a definite link rejection before schedule admission. Keep the scan bounded and stop on lease loss or an uncertain result.

Local acceptance uses a failed target, dependent drafts and compatible ready stock. Check that the dependents stay in draft, the ready stock fills the first and subsequent content slots via LOCAL/BOT, and replay creates no second assignment. Exercise lost lease and unknown schedule outcomes separately. The run makes no paid generation or Telegram sends.

проверено: 2026-12-24, версия 1bc2228cc8e05355df00e627a9c3d5e9ad3871f6, Test / «Test 2».
Две зависимые заготовки со ссылкой на FAILED-пост и три готовые заготовки, «только
запас» + расписание через бота: запуск `cmy1zj3a200gp0cosqeq0suac` поставил три готовые
(LOCAL, botOnly, системный бот) в первый и два следующих контентных слота, зависимые
остались черновиками, генерации и расходов нет. Повтор `cmy1zxa31000j0clj9b3r4gu6`:
`scheduled: 0`, назначения не изменились. Потеря lease, неизвестный исход и предел
просмотра на проде не воспроизводились: локально 4 теста (replay, unknown admission,
lease lost, scan limit) и оба затронутых набора (92 теста) прошли. Отправок в Telegram
не было. Пять постов и расписание `cmy1zh65300510cosfvf4asj9` удалены (GET 404),
настройки AI «Test 2» возвращены (сохранение добавило пустой `slotLengthOrder`).
