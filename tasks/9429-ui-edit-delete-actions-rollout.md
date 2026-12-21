---
id: 9429
title: Перевести все кнопки «Редактировать»/«Удалить» сайта на общие IconButton и EditDeleteActions
project: nexeloq
stage: 1
origin: owner
status: accepting
order: 9429
depends: [9428]
links: чат владельца 2026-12-21
estimate: 4
---

# Раскатка единых кнопок «Редактировать»/«Удалить»

## Что сделать

После задачи 9428 перевести собственные кнопки «карандаш/корзина» на `IconButton`/`EditDeleteActions` (размер `sm`/`md`/`lg` вместо своих стилей).
Файлы с `Pencil` и `Trash2` вне общего компонента: `workspace-members-section`, `roles-workspace`, `ad-sales-sales-tab`, `ad-campaign-row-actions`,
`ad-hypothesis-row-actions`, `cross-promotion-plan-card`, `promo-card`, `cross-promotion-publication-post-editor`, `mutual-promotion-folder-card`,
`mutual-promotion-saved-post-card`, `bot-card-shell`, `telegram-network-card`, `telegram-channel-message-templates-modal`, `template-card-actions`,
`unified-import-calendar-preview`, `channel-economics-editor`, `telegram-calendar-planner-format-settings`, `message-actions`.
Пункты меню с иконкой карандаша (не кнопки) не трогать. Делить на PR по 3–5 файлов, до 300 строк.

## Регрессионный тест

Тесты затронутых компонентов остаются зелёными; для каждого перенесённого места проверка, что кнопка имеет нужное имя и синий/красный стиль.

## Приёмка

Локально: пройтись по страницам из списка, кнопки одинаковые.

## Рамки

Серия небольших PR.

## Итог

Срез 1 (#1302): `template-card-actions`, `mutual-promotion-saved-post-card`, `unified-import-calendar-preview`.
Срез 2: `channel-economics-editor`, `telegram-calendar-planner-format-settings` (иконочные кнопки удаления; тесты на имя и красный стиль).
Остальные файлы из списка (`workspace-members-section`, `roles-workspace`, `ad-sales-sales-tab`, `ad-campaign-row-actions`, `ad-hypothesis-row-actions`,
`cross-promotion-plan-card`, `promo-card`, `mutual-promotion-folder-card`, `bot-card-shell`, `telegram-network-card`,
`telegram-channel-message-templates-modal`, `message-actions`) — только пункты меню с иконкой, по условию задачи не трогаем.
Текстовые кнопки «Edit»/«Clear post» с иконкой остаются обычными `Button`.
