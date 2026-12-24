---
id: 9541
title: "Удаление поста из приложения оставляет ссылку на него в плане ВП и пост в канале"
project: nexeloq
stage: 1
status: done
order: 9541
depends: [9525]
links: "Issue #1857"
origin: agent
estimate: 2
---
`deleteManagedPostsBatch` (`telegram-managed-post-deletion.service.ts`) и `deleteManagedPost`
(`telegram-managed-post-move.service.ts`) удаляют запись опубликованного поста, не проверяя
ссылки из `CrossPromotionPlan.placementPostIds`. Сообщение остаётся в канале, и после срока
его никто не удалит. Такое удаление для активной или запланированной ВП должно отклоняться
с понятной причиной (или сначала удалять пост из Telegram). Что удалило пост в #1833,
не установлено. Приёмка: регрессионный тест на оба пути.
проверено: 2026-12-23 UTC, версия ca1f3258fbb0306d55427ab007d81cf78bc9263d (web 777fa5c6d), workspace Test под Test Agent: ВП ZZ-9541-2026-12-23 (план cpscc70cab795b95e64f23fad, пост cmxzr5rim001k0cs9modrlnvd, сообщение 424 в Test 2) опубликована; одиночный DELETE поста вернул 409 с названием ВП, delete-batch — SKIPPED с той же причиной, пост остался; черновик без ВП (cmxzr6oft001w0cs9qg3evy5g) удаляется. Очистка: DELETE плана убрал строки и сообщение 424 (forward: MESSAGE_ID_INVALID), ZZ-9541 планов и постов не осталось.
