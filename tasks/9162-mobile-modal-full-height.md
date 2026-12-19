---
id: 9162
title: Модалки на телефоне на всю видимую высоту, кнопки ВП без горизонтального переполнения
project: nexeloq
stage: 2
status: done
order: 9162
origin: owner
estimate: 2
links: PR #768
---
Скриншот владельца (Edit promotion в Telegram на iPhone): окно занимало 80dvh с пустой полосой снизу, ряд «Update in all channels» / «Delete and publish…» вылезал за правый край.

Сделано: `Modal` на мобильном считает высоту от visualViewport (`--modal-vh`, запас 100dvh), доходит почти до низа, тело скроллится, футер внизу с safe-area; на sm+ без изменений (80dvh). Ряды действий ВП в `cross-promotion-plan-view.tsx` переносятся (flex-wrap). Тесты: `modal-height.test.tsx`. Публикации не затронуты.
проверено: 2026-12-18 UTC, версия 05bfbf2a2cd0f4b0e71c31786afed3481cf7869f (содержит e8dd12741), дымовая проверка на проде в профиле default при ширине 390x844: модалка Import открыта, оверлей на всю высоту 844px, у окна max-height 100% (раньше 80dvh=675px), горизонтального переполнения нет (scrollWidth=clientWidth=390); ряд действий ВП вживую не открывался (в рабочей области нет ВП/каналов), покрыт modal-height.test.tsx; тестовых данных не создавалось
