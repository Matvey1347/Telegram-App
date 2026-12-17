---
id: 245
title: "Единый UX модалок: медиа AI Posting и энциклопедия креативов (остаток 222)"
project: nexeloq
stage: 2
status: queued
order: 245
depends: [222]
links: задача 222, docs/design-system/FORM_PATTERNS.md «Create, save and delete feedback»
origin: agent
estimate: 2
---
Завершить не покрытые PR #653 действия в `ai-posting-media-preference-editor.tsx` (загрузка и анализ) и `creative-encyclopedia.tsx` (создание, комментарии, удаление). Проверить также остальные окна из задачи 222 и оформить их действия в этом или последующем срезе. Использовать `Modal loading`, отключённый футер и один компактный результат; при ошибке сохранять форму. Для каждого действия проверить pending, ошибку и успех регрессионными тестами, выполнить приёмку в локальном превью на телефоне и десктопе.
