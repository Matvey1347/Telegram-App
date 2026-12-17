---
id: 253
title: Срочно: ВП Edit promotion — ошибка Post text без видимого поля
project: nexeloq
stage: 1
status: in_progress
order: 253
depends: [33]
origin: owner
estimate: 1
---
Скриншот владельца 2026-12-17: «Fix the highlighted fields before saving: Post text», а подсвеченного поля не видно. Причина: пост ВП (Partner post 1) лежит в свёрнутой секции «2 My side» (и сам редактор поста свёрнут, пока пуст), тогда как открыта «3 Partner side». Требование текста для DIRECT_MUTUAL корректное, ложного условия нет.

Сделано: при ошибке валидации раскрываются секции с невалидными полями (My side / Partner side) и редактор поста, страница прокручивается к нему, ошибка подписана в самом поле; сообщение внизу называет секцию («My side → Post text»). Публикации, расписание, claim не затронуты.

Приёмка (локально): в «Create promotion» свернуть «My side», нажать «Create» — секция раскрыта, у поста красная рамка и «Post text is required.», внизу «My side → Post text».
