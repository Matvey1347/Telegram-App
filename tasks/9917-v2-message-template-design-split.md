---
id: 9917
title: "Новый дизайн: шаблоны сообщений без проверок дизайна в общих компонентах"
project: nexeloq
stage: 1
status: queued
order: 200
depends: [9897]
origin: coordinator
estimate: 2
---
В задаче 9897 новый и классический вид окон шаблонов сообщений различаются проверками дизайна прямо в общих компонентах, что противоречит `docs/design-system/nexeloq-v2/SPEC.md` §1. Вынести отличия v2 из `telegram-channel-message-templates-modal.tsx`, `telegram-channel-message-template-editor.tsx`, `telegram-channel-message-template-settings.tsx` и `telegram-channel-message-template-layout-options.tsx` в `v2/`, общую логику держать в хуках. Классика остаётся пиксель в пиксель как в `main` до 9897, поведение v2 не меняется.

Приёмка: в классическом дизайне оба окна на 390 и 1440 px дают 0 отличающихся пикселей по сравнению с `main` до 9897; в `/new` список и редактор шаблонов выглядят и работают как после 9897.
