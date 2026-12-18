---
id: 268
title: Удаление одной кнопкой: убрать модалки подтверждения «вы уверены»
project: nexeloq
stage: 1
origin: owner
status: in_progress
order: 10040
estimate: 3
---
Запрос владельца 2026-12-17: убрать модалку «точно удалить»/ввод слова. Срез 1: общий `ConfirmDeleteModal` стал удалением без диалога (запуск сразу, успех — alert «Удалено.», ошибка — alert API-слоя); `DealFinanceTransactionDeleteModal` без поля ввода, одна кнопка «Delete» и чекбокс «Also clear the deal value» (по умолчанию выключен). Возврат запланированных постов в черновики (не удаление) оставлен с подтверждением через `ConfirmActionModal`.

Срез CRM: удаление сообщений из меню без подтверждения, с выбором удаления только у себя или у всех (PR #839).

Срез Groshly: `FinanceConfirmModal` запускает действие сразу (архив счёта/категории/цели/инвестиции, удаление долга, транзакции, перевода, бюджета, чата ассистента, отмена платежа); диалог оставлен только для «Удалить все данные» и отката импорта (`requireConfirmation`).

Осталось (follow-up): Groshly (`products/finance`: assistant chats, savings, privacy, investment detail), удаление бота/аккаунта в `telegram-bots`, `window.confirm`-подобные места, не использующие `ConfirmDeleteModal`.
