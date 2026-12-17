---
id: 244
title: Повтор задачи 20: own channels promoted не создаётся на проде (Create молча отказывает)
project: nexeloq
stage: 1
status: accepting
order: 36
depends: [20]
links: apps/web/src/components/features/growth/ad-campaigns/cross-promotion-plan-modal.tsx, apps/web/src/components/features/growth/ad-campaigns/cross-promotion-submit-validation.ts, apps/web/src/components/features/growth/ad-campaigns/own-promotion-publications.ts
origin: agent
estimate: 2
---
Повтор задачи 20. Проверка 2026-12-17 на проде (версия ad627dea, рабочая область `Test`, канал размещения «Test 2», продвигаемый «Test Hi Bot», аккаунт MTProto @tgManage770).

Что работает: Взаимопиар → New placement → «Свои каналы» открывает «New own-channel promo»; есть переключатель Publication source «Saved promo / Custom post»; «Custom post» даёт заголовок, текст и медиа; для продвигаемого канала есть «Create a new invite link» (общая) и «Unique links by publishing channel» (кнопка «Test 2», после создания меняется на «Use shared link»); имя новой ссылки подставляется как «18/12//Test 2//—» (дата//канал//просмотры; на момент создания просмотров нет, стоит «—»). Обе ссылки реально создались в Telegram.

Что не сошлось: кнопка «Create» не создаёт размещение. Форма остаётся открытой с «Fix the highlighted fields before saving.», ни одно поле не подсвечено (в DOM нет красных рамок, только красные звёздочки обязательных полей). Заполнено всё: название, Test 2, Custom post с заголовком и текстом, дата 18.12.2026, время (00:11 и 00:20), продвигаемый Test Hi Bot, общая ссылка (в том числе перевыбрана после загрузки списка) и отдельный вариант с уникальной ссылкой для Test 2. Результат одинаковый. Сообщение выставляет `submit` в `cross-promotion-plan-modal.tsx` (`canSubmitCrossPromotion` вернул false, `setShowValidationErrors(true)`). Подозрения: `hasFormats` (у Test 2 могут быть ad-форматы, а выбора формата в режиме «Свои каналы» не видно, видна лишь подсказка «No available advertising slots for this date») или `ownPromotionPost` возвращает null.

Сделать:
- Воспроизвести локально (Test 2 с ad-форматом без выбранного формата, Custom post, одна общая ссылка) и найти условие, по которому `canSubmitCrossPromotion` отказывает; регрессионный тест.
- Если причина в формате: показывать выбор формата или не требовать его для «Свои каналы». Любая невалидность должна подсвечивать конкретное поле и называть его в сообщении.
- Имя ссылки: в описании задачи формат «канал · дата · просмотры», в UI «дата//канал//просмотры»; зафиксировать, какой формат нужен.
- Приёмка заново на `Test` / «Test 2»: общая ссылка, уникальная ссылка, Saved promo (нужен сохранённый промо для Test Hi Bot), размещение создаётся и видно во вкладках.

Тестовые данные прошлой проверки (в приложении нет потока удаления или отзыва инвайт-ссылок, нужно убрать вручную): две инвайт-ссылки канала «Test Hi Bot» в workspace `Test`, имена «ZZTEST-V20 18/12//Test 2//—» и «ZZTEST-V20-U 18/12//Test 2//—». Размещение, посты и черновики не созданы (локальный черновик удалён).

## Результат

Причина: в режиме «Свои каналы» нет выбора формата, а `canSubmitCrossPromotion` требовал формат для каналов с ad-форматами. Теперь для OWN_CHANNELS формат не требуется. Формат имени ссылки оставлен как в UI: «дата//канал//просмотры». Приёмка на проде выполняется проверяющим после деплоя (создание ссылок вручную удалить в Telegram).
