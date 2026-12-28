# AGENTS

Short map for every agent session. Full rules: `docs/agents/ENGINEERING_RULES.md`
(the former long AGENTS.md, section by section). Read only the section your task needs.

## Hard rules

- **Secrets:** never print, log, commit or pass in argv secrets, tokens or
  credential-bearing URLs; report only names and redacted metadata.
  [Secret handling](docs/agents/ENGINEERING_RULES.md#secret-handling--mandatory)
- **Publication deadlines:** ads and VP publication are revenue-critical; nothing
  gates or holds the publication lane; per-post atomic claims stay. Changes to
  scheduling, transport, claims or publication run the regressions in
  `docs/telegram/PUBLICATION_RELIABILITY.md`.
  [Rule](docs/agents/ENGINEERING_RULES.md#critical-publication-business-rule)
- **Prod tests:** only the Nexeloq test workspace `Test` and its test channels
  (login and header: Production publication test cleanup); the working
  workspace only if the owner said so for that task; unique marker; record every created ID and delete it through the app right
  after the check. **Groshly:** only the test admin account from `.env.users`;
  never create anything test in the owner's personal Groshly account. [Cleanup](docs/agents/ENGINEERING_RULES.md#production-publication-test-cleanup)
- **One task = one issue = one branch from latest `main` = one PR**, about 300
  handwritten lines, regression test for every bug, acceptance scenario in the
  PR. Never a second PR or thread for a task that already has one.
  [Workflow](docs/agents/ENGINEERING_RULES.md#development-workflow)
- **No merge to `main` within ±30 minutes of a scheduled ad/VP publication.**
- Never destroy uncommitted user changes; stop dev servers you started.
- Product boundaries: no product-to-product implementation imports
  (`docs/architecture/PRODUCT_BOUNDARIES.md`).

## Where things are

- `apps/api` NestJS host, domains in `src/domains/*`, Telegram adapters only in
  `src/telegram/shared`. Rules: `apps/api/AGENTS.md`.
- `apps/web` Next.js host. Rules: `apps/web/AGENTS.md`.
- `packages/shared` contracts used by API and web: `packages/shared/AGENTS.md`.
- `products/finance` consumer Finance (Groshly); `apps/standalone/finance` hosts.
- Prisma: `apps/api/prisma/schema.prisma` + migrations, always changed together.
- Full map: [Project map](docs/agents/ENGINEERING_RULES.md#project-map).

## How work flows

- Queue: GitHub Issues when `issueQueue` is on (`docs/agents/ISSUES_WORKFLOW.md`), else
  `tasks/*.md`; table `node tools/agents/progress.mjs roadmap --print`; rules
  `docs/agents/PROGRESS_AND_USAGE.md`. Find or add the task before starting.
- Agents: `docs/agents/MULTI_AGENT.md`. Launch executors only through
  `node tools/agents/delegate.mjs run`; the LaunchAgent dispatcher
  (`tools/agents/dispatch.mjs`) fills free slots. Owner wishes:
  `docs/agents/OWNER_WISHES.md`.
- Autonomy: agents merge their own PRs after green CI and the other provider's
  review (with `claudeReviewOnly` in the machine config: a fresh Claude thread), accept the task **locally first** (prod only for the classes in
  `ENGINEERING_RULES.md#acceptance-local-first`) and close it; the owner never
  merges or accepts by hand.
- Skills: `.claude/skills` (Codex `.codex/skills`), index `.claude/skills/README.md`.
  Executor uses `tdd`; reviewer uses `code-review` with
  `docs/agents/CODING_STANDARDS.md` and the task file as spec, at most 2 rounds;
  coordinators hand off with `handoff` (`docs/agents/COORDINATOR_HANDOFF.md`).
- Domain words: `GLOSSARY.md`, decisions `docs/adr/`, `docs/agents/domain.md`.

## Before and after code

- Graph first: `node tools/agents/graph.mjs seed`, then `graphify query|explain|path`
  before grep or reading files; `graphify update .` after edits.
  [graphify](docs/agents/ENGINEERING_RULES.md#graphify)
- Reuse before creating selectors, modals, query hooks or API types.
  [Reuse](docs/agents/ENGINEERING_RULES.md#reuse-before-creation)
- Checks by change type: [Change classification](docs/agents/ENGINEERING_RULES.md#change-classification),
  [Tests required](docs/agents/ENGINEERING_RULES.md#tests-required),
  [Definition of done](docs/agents/ENGINEERING_RULES.md#definition-of-done).
- Files: 100-400 lines target, 800 hard; `pnpm architecture:check`.
  [File-size policy](docs/agents/ENGINEERING_RULES.md#file-size-policy)
- Production timers, polling, logging, external calls: `docs/runtime-cost-efficiency.md`.
- Release: `pnpm release:check`.
  [Release gate](docs/agents/ENGINEERING_RULES.md#local-ai-expense-release-gate)
- Pattern docs: modal drafts `docs/design-system/MODAL_DRAFTS.md`, System Bot
  post import `docs/external-integrations/system-bot-post-import.md`, icons
  `docs/emoji-architecture.md`, frontend design `docs/design-system/*`.
