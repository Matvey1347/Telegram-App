# 1418 — Recover an expired native scheduled duplicate

An owner-approved expired imported native schedule can be withdrawn after
verifying a distinct published copy. Keep the published copy and prevent stale
queue observations from reviving the imported row.

Acceptance: withdraw the exact expired scheduled ID, verify the published ID
still resolves, and reconcile the imported row. A lost acknowledgement must
retain the claim and forbid a repeat dispatch. Deployment depends on #1415.
