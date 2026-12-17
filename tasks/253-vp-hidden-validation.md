---
id: 253
title: Срочно: ВП Edit promotion — ошибка Post text без видимого поля
project: nexeloq
stage: 1
status: accepting
order: 253
depends: [33]
origin: owner
estimate: 1
---
Скриншот владельца 2026-12-17: «Fix the highlighted fields before saving: Post text», а подсвеченного поля не видно. Причина: пост ВП (Partner post 1) лежит в свёрнутой секции «2 My side» (и сам редактор поста свёрнут, пока пуст), тогда как открыта «3 Partner side». Требование текста для DIRECT_MUTUAL корректное, ложного условия нет.

Сделано: при ошибке валидации раскрываются секции с невалидными полями (My side / Partner side) и редактор поста, страница прокручивается к нему, ошибка подписана в самом поле; сообщение внизу называет секцию («My side → Post text»). Публикации, расписание, claim не затронуты.

Приёмка (локально): в «Create promotion» свернуть «My side», нажать «Create» — секция раскрыта, у поста красная рамка и «Post text is required.», внизу «My side → Post text».


Приёмка (2026-12-17, локально, e2e_* база на localhost:5433, Chrome): временный owner-flow сценарий (удалён после прогона, в PR не входит): «New Direct VP» → Write manually → username партнёра, «My side» свёрнут, «Create» → «My side» раскрыт, у поста красная рамка, «Post text is required.», внизу «My side → Post text», план не создан. Существующий сценарий `pnpm test:e2e vp` тоже PASS. Записей на проде не создавалось.
Прод-смоук (2026-12-17): `https://api.nexeloq.com/api/health` version `441c958…` содержит коммит фикса 8471f932f; `nexeloq.com` отвечает 200.
