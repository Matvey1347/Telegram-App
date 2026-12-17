---
id: 233
title: Единый UX сохранения в модалках: остаток задачи 225 (встроенное создание ссылки, промо отправка боту)
project: nexeloq
stage: 2
status: accepting
order: 233
depends: [225]
links: задача 225 (PR 638), задача 210
origin: owner
estimate: 1
---
Остаток серии 225: `own-promotion-invite-links.tsx` (встроенное окно «Create channel tracking link» через общий `TelegramInviteLinkCreateInline`), решение по «Send to bot» внутри формы промо (сейчас кнопка со своим состоянием, окно целиком не блокируется), регрессии для hypothesis-form-modal и folder-form-modal, приёмка локально в превью (телефон и десктоп).


## Блокер

PR 735 открыт (ветка r233-build-mxr67xiq). Код и тесты готовы. Не влит: 2 раунда ревью исчерпаны, блокер ревью «приёмка в превью телефон/десктоп» не закрыт, так как `pnpm dev:ai-posting:preview` не вливает ветку из-за конфликтов стека превью (apps/standalone/finance/web/tsconfig.tsbuildinfo и файлы CRM/бот-модалок/финансов, которых эта задача не трогает). CI на новом head 15e4421a ещё не отчитался, ветка отстаёт от main на 4 коммита. Нужно: починить стек превью, пройти приёмку, влить main и CI.
