---
id: 248
title: Срочно: «Send promo to bot» — выбрать/создать ссылку и заменить ссылки в посте перед отправкой
project: nexeloq
stage: 2
status: done
order: 0
depends: [199, 200]
links: слова владельца 2026-12-17 (срочно, нужно на прод сегодня)
origin: owner
estimate: 1
---
В окне «Send promo to bot» (`promo-quick-send-modal.tsx`) необязательный блок «Link»: выбрать существующую invite-ссылку канала или создать новую тут же (существующие `TelegramInviteLinkSelect`, `TelegramInviteLinkCreateInline`, `useRegisterTelegramInviteLink`). Выбранная ссылка через `replaceAllLinksInPost` (задача 200) заменяет все ссылки поста (текст, markdown, `<a href>`, кнопки-URL) и уходит боту; без выбора пост не меняется. Форма промо уже имеет `PromoLinkReplace` (задача 200). `{{invite_link}}` и `Promo.defaultInviteLinkId` не возвращаются.

Приёмка: локально — выбрать ссылку в окне, увидеть в боте пост с новой ссылкой; без выбора пост прежний.

проверено: 2026-12-17 UTC, версия a4256f84c1e6d4d4501c42d531ec7d2e89526c7f, на проде в workspace Test (канал «Test Hi Bot», маркер V248-VERIFY-1217): в «Send to bot» виден блок Link; создана invite-ссылка прямо в окне, при отправке боту ушёл текст с обеими ссылками, заменёнными на новую (post-preview SENT); без выбора ссылки текст ушёл прежним. Тестовое промо удалено через приложение; тестовая invite-ссылка V248-VERIFY-1217-link (id cmxrvwmts00880ct7fefmjtjg) осталась: в приложении нет отзыва/удаления ссылок.
