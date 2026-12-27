---
id: 9362
title: ВП: vpViews по каналам читает только старые папки
project: nexeloq
stage: 1
status: in_progress
order: 9362
depends: [9361]
links: issue #2663
origin: agent
estimate: 2
---
`readVpViews` (`dashboard-postcard-vp-views.ts`) считает просмотры ВП по каналам только из `MutualPromotionPostDelivery`; с 12.12 ВП живут в `CrossPromotionPlan`. Поля `vpViews`/`funnel` в вебе пока не выводятся, поэтому владелец расхождения не видит. После 9361 перевести на общую `readCrossPromotionPosts` (`dashboard-vp-plan-posts.ts`) и показать частичность суммы так же, как в 9361.

Приёмка: просмотры по каналам совпадают с итогом периода теста ВП на одних и тех же постах.

Также: пост плана без Telegram-поста сейчас гасит всю сумму (`missing_post`); честнее считать его в `postsTotal`, но не в `postsCounted` («по N из M»). На проде таких постов 0 (проверено 2026-12-26).
