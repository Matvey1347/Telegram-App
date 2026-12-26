---
id: 10127
title: Маршрутизация: меньше Opus и дорогих моделей
project: nexeloq
stage: 1
status: in_progress
order: 10127
depends: []
links: issue #2661
origin: owner
estimate: 2
---

Standard для всех видов задач: Terra medium, затем Opus medium; complex и critical без изменений. Ревью по возможности у другого провайдера, код Codex проверяет Opus, не Haiku. Astra trial не включать; Sonnet и Fable не добавлять.

Приёмка локально: тесты маршрутизации и диспетчера подтверждают порядок моделей, effort, fallback и кросс-провайдерное ревью; диспетчер использует общий маршрутизатор. Прод и база данных не затрагиваются. PR не вливать; передать координатору голову и состояние CI и ревью.
