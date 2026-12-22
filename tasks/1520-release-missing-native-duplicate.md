---
id: 1520
title: Освободить будущий слот подтверждённо отсутствующего нативного дубля
project: nexeloq
stage: 1
status: in_progress
order: 1520
depends: [1418]
links: https://github.com/Matvey1347/Telegram-App/issues/1520
origin: owner
estimate: 1
---

# 1520 — Release the slot of a confirmed missing native duplicate

An owner previews and applies the retirement of one exact future `MISSING`
native row whose identical content is already published. The operation never
sends to or deletes from Telegram.

Acceptance: the exact occurrence becomes AVAILABLE, the published copy and all
other schedules are unchanged, a replay changes nothing and a later import does
not revive the row. Stale approvals, incomplete reads, ambiguous copies, claims,
uncertain sends, ads and VP are refused.

The live copy must be proven identical in photo and link targets, no other
published copy of any age may exist, and an import already in progress cannot
recreate the row after retirement.
