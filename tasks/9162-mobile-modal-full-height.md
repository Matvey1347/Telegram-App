---
id: 9162
title: Модалки на телефоне на всю видимую высоту, кнопки ВП без горизонтального переполнения
project: nexeloq
stage: 2
status: accepting
order: 9162
origin: owner
estimate: 2
links: PR #768
---
Скриншот владельца (Edit promotion в Telegram на iPhone): окно занимало 80dvh с пустой полосой снизу, ряд «Update in all channels» / «Delete and publish…» вылезал за правый край.

Сделано: `Modal` на мобильном считает высоту от visualViewport (`--modal-vh`, запас 100dvh), доходит почти до низа, тело скроллится, футер внизу с safe-area; на sm+ без изменений (80dvh). Ряды действий ВП в `cross-promotion-plan-view.tsx` переносятся (flex-wrap). Тесты: `modal-height.test.tsx`. Публикации не затронуты.
