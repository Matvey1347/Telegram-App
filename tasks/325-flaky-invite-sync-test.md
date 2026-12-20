---
id: 325
title: Стабилизировать тест invite-sync при FLOOD_WAIT
project: nexeloq
stage: 1
status: in_progress
order: 325
depends: []
links: слова владельца 2026-12-19
origin: owner
estimate: 1
---

Убрать зависимость теста продолжения после FLOOD_WAIT от реального времени без изменения поведения сервиса. Проверка: файл теста проходит 20 раз подряд и сохраняет ожидание задержки 1 800 000 мс.
