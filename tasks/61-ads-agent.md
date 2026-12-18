---
id: 61
title: Агент рекламы и трафика: воронка и узкое горлышко
project: nexeloq
stage: 3
status: accepting
order: 130
depends: [9, 8]
links:
estimate: 12
---
Считает воронку просмотры → заявки → вступления → удержание по каждой ссылке и креативу,
показывает, на каком шаге теряем. Расчёты алгоритмом, LLM только для объяснения и гипотез.

Срез 1 влит (PR #887): `detectFunnelBottleneck`, `analytics.bottleneck` в детали кампании.
Остались: разрез по ссылкам и креативам в API/UI, LLM-объяснение и гипотезы, показ в web,
проводка `aggregateBottleneckInputs`, тест проводки в `campaignDetailMetrics`.
