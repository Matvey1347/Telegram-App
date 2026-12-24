# 0001. Record hard-to-reverse decisions as ADRs

Date: 2026-12-14. Status: accepted.

An ADR is written only when a decision is hard to reverse, not obvious from
the code, and a real alternative existed. Format and rules:
`.claude/skills/domain-modeling/ADR-FORMAT.md`. ADRs live in `docs/adr/`,
numbered; agents read the ones that touch the area they change and flag
contradictions instead of silently overriding them.
