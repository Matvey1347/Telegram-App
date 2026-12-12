---
id: 55
title: Дневной бюджет и лимит запросов на AI
project: nexeloq
stage: 1
status: queued
order: 93
depends: [53]
links: 
estimate: 3
---
Перед любым обращением к модели проверка: лимит запросов в минуту и дневной бюджет в долларах на workspace и пользователя (отдельно Groshly). При превышении понятное сообщение, а не обрыв. Защищает от неожиданных расходов вроде $20 за день. Источник: курс AI Engineering (youtu.be/qxjRBj0MZaQ), выводы в docs/agents/AI_ENGINEERING_NOTES.md.
