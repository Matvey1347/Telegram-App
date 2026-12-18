# Creative performance verdict

Code: `apps/api/src/domains/growth/creative-performance.ts` (one service; reuse it, do not copy thresholds).
Inputs come from `buildCampaignFunnel` (views, requests, subscribers remaining after admission, cost).

- Sample gate: views >= 1000 and requests >= 20, else `insufficient_data` ("мало данных").
- bad: views->requests < 0.5%, or requests->subscribers < 30%, or cost per subscriber > 1.25x benchmark.
- good: views->requests >= 2%, requests->subscribers >= 60%, cost per subscriber <= 0.8x benchmark (if a benchmark exists).
- Anything between stays `insufficient_data`.

Benchmark: in the campaign list, cost per subscriber of the other campaigns in the same currency (pooled, at least 3 peers with subscribers; `benchmarkCostPerSubscriber`, `applyCreativeBenchmarks`). Cost is never compared across currencies. Without a benchmark the verdict uses the funnel only.

Status: step 1 service + tests; step 2 verdict `analytics.creativeVerdict` on campaign list/detail API and badge on the campaign tile (per-campaign funnel, no benchmark yet).
Not covered: workspace creatives encyclopedia has no link to campaigns/placements (only `creativeKey` hash on placements); aggregation per creative needs that link.

Creatives list: `AdCampaign.workspaceCreativeId` links a campaign to a creative from the creatives encyclopedia; `evaluateCreativeFromCampaigns` pools the funnel of all its campaigns (an unknown value makes that total unknown; cost is pooled only within one currency) and `WorkspaceCreative.performanceVerdict` is returned by the list endpoint. A creative with no linked campaigns is `insufficient_data`. `workspaceCreativeId` is accepted by campaign create/update (`campaign-creative-link.ts`, same-workspace check, null unlinks) and returned in campaign rows. The creatives-list verdict uses the workspace cost benchmark by currency (price/joined of campaigns, at least 3). The campaign form has a Creative select (`campaign-creative-select.tsx`) that sets it.

Per channel: the creatives list also returns `performanceChannels` (the same verdict computed per channel the creative ran in), shown on the creative card.

## Funnel bottleneck (task 61)

`campaign-bottleneck.ts` extends the funnel with a 7-day retention step:
views → requests → subscribers → retained. Each step rate is divided by its
"good" threshold (same thresholds as above; retention good ≥ 0.8, bad < 0.5);
the step with the lowest score below 1 is the bottleneck. Below the minimum
views/requests sample the status is `insufficient_data`. Per link/creative use
`aggregateBottleneckInputs` (retention weighted by subscribers). Pure
algorithm: an LLM may only explain the result or propose hypotheses.
Exposed as `analytics.bottleneck` in the campaign detail.

Web: the campaign analytics panel shows a "Funnel bottleneck" row with the step name from `analytics.bottleneck`.
