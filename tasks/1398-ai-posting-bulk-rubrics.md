---
id: 1398
title: AI Posting settings save can time out for large rubric profiles
project: nexeloq
stage: 1
origin: agent
status: in_progress
order: 1398
depends: []
links: https://github.com/Matvey1347/Telegram-App/issues/1398
---

## Acceptance

Save a synthetic profile with 44 spheres, 31 rubrics, four lengths and 12 media preferences against local PostgreSQL with per-query latency. Reload the profile and verify sphere hierarchy, rubric icons and length assignments. Confirm that a failed replacement leaves the prior version intact.
