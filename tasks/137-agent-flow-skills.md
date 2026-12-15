---
id: 137
title: Флоу агентов: скиллы (grill, to-tickets, implement, review, retro, handoff), стандарты ревью, глоссарий
project: nexeloq
stage: 1
status: accepting
order: 0
depends: []
links: одобрение владельца 2026-12-14 (документ «Флоу разработки Nexeloq: что взять из скиллов Matt Pocock»); связано с 119; #414 #418 и PR флоу (AGENTS.md, ревью, handoff)
estimate: 3
origin: owner
---
Внедрить в репозиторий скиллы из mattpocock/skills (MIT) и обвязку под наш трекер:
`.claude/skills` (+ ссылки в `.codex/skills`), `docs/agents/issue-tracker.md`,
`docs/agents/domain.md`, `GLOSSARY.md`, `docs/adr/`, `docs/agents/CODING_STANDARDS.md`
(читает только ревьюер). Следующие PR: короткий AGENTS.md (только указатели),
ревью по двум осям не больше двух кругов, координатор без длинной истории,
диспетчер не перезапускает задачи с открытым PR.

Приёмка: в свежем worktree Claude Code видит `/to-tickets`, `/implement`,
`/handoff`, `/retro`; Codex видит те же скиллы; `pnpm test:tooling` и
`ARCHITECTURE_STRICT=1 pnpm architecture:check` зелёные; `progress.mjs roadmap --check` зелёный.
