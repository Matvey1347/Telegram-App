---
id: 248
title: Срочно: «Send promo to bot» — выбрать/создать ссылку и заменить ссылки в посте перед отправкой
project: nexeloq
stage: 2
status: accepting
order: 0
depends: [199, 200]
links: слова владельца 2026-12-17 (срочно, нужно на прод сегодня)
origin: owner
estimate: 1
---
В окне «Send promo to bot» (`promo-quick-send-modal.tsx`) необязательный блок «Link»: выбрать существующую invite-ссылку канала или создать новую тут же (существующие `TelegramInviteLinkSelect`, `TelegramInviteLinkCreateInline`, `useRegisterTelegramInviteLink`). Выбранная ссылка через `replaceAllLinksInPost` (задача 200) заменяет все ссылки поста (текст, markdown, `<a href>`, кнопки-URL) и уходит боту; без выбора пост не меняется. Форма промо уже имеет `PromoLinkReplace` (задача 200). `{{invite_link}}` и `Promo.defaultInviteLinkId` не возвращаются.

Приёмка: локально — выбрать ссылку в окне, увидеть в боте пост с новой ссылкой; без выбора пост прежний.
