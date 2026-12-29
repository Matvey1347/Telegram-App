# Engineering rules (moved verbatim from AGENTS.md)

`AGENTS.md` is a short navigation page loaded into every agent session. This
file keeps the full text of the repository rules it links to. Read the section
your task needs, not the whole file. Where the text below says "this root
file", it means `AGENTS.md` together with this file.

## Project map

- `apps/api`: NestJS API composition host. Internal business modules live under `src/domains/{finance,growth,identity,operations,telegram,workspace}`; cross-domain infrastructure remains in `src/common`, `src/prisma`, and `src/telegram/shared`.
- `apps/web`: Next.js App Router composition host. URL-preserving route groups live under `src/app/(domain)`; internal domain UI and clients live under `src/components/features` and `src/lib/features`; shared providers, UI primitives, and app-wide utilities remain at their top-level locations.
- `apps/standalone/finance/{api,web}`: independent Finance composition hosts. They depend on the Finance product and are included in the repository architecture check.
- `products/finance`: the independent consumer Finance product. Its API use cases live in `api/*`, its thin Telegram runtime adapter in `bot/*`, and its product-owned UI, state, localization, and clients in `web/*`.
- Legacy `SimpleFinance*` Prisma records are retained as a non-runtime data layer
  until an approved data-retention migration; they are distinct from both
  consumer Finance and `apps/api/src/domains/finance`.
- `packages/shared`: shared TypeScript contracts used across API and web. Put stable cross-app response types here when both sides consume them.
- `apps/api/prisma/schema.prisma` and `apps/api/prisma/migrations`: database contract and migrations. Schema/API changes are incomplete until both are updated.
- Telegram adapters: `apps/api/src/telegram/shared/*` is the single integration layer for MTProto/Bot API details, parsing, entity resolution, and Telegram-specific helpers.
- Domain services: feature modules in `apps/api/src/domains/*/*` own business rules and Prisma orchestration. Reuse helpers before adding parallel logic paths.
- Telegram bots: `apps/api/src/domains/telegram/telegram-bots/core` is platform runtime infrastructure; `telegram-bots.module.ts` is the single Nest composition root that wires product adapters without making their implementation platform code.
- Frontend providers/components/lib: providers own app-wide state and feedback; `components/features/*` own domain UI; `lib/features/*` own domain clients and helpers; shared client behavior stays directly under `lib`.

## Global agent policy

- This root file is the single source of repository-wide agent guidance.
- Do not create `AGENTS.md` files inside `products/*` or product subfolders.
- The development-only scoped agents `finance-product`, `support-platform`, and
  `partner-platform` in `.codex/agents/` are permitted product/platform routing.
  They must read this workflow and the product-boundary document, stay within
  their declared scope, and never become production runtime services. Do not
  add other product-specific agents without an explicit architecture decision.
- Existing `apps/api/AGENTS.md`, `apps/web/AGENTS.md`, and
  `packages/shared/AGENTS.md` describe their technical hosts only; they do not
  define product agents or override this global policy.

## Development workflow

`tasks/*.md` is the single list of planned work and its status (project,
stage, status, queue order, estimate); `docs/ROADMAP.md` holds descriptions and
acceptance scenarios. The status table is not committed: print it with
`node tools/agents/progress.mjs roadmap --print`. Queue, owner digest and
subscription-limit rules: `docs/agents/PROGRESS_AND_USAGE.md`. These rules
apply to every agent (Claude, Codex, others) and to humans.

- Before starting, find the task in `tasks/`. If it is missing, add a task file
  first and place it in the queue by the rules of `PROGRESS_AND_USAGE.md`. If
  it is already `in_progress`, `accepting` or `done`, do not start a parallel
  fix; continue the existing issue/PR or reopen it with new evidence.
- Limit spend per task is collected automatically from local agent logs
  (`progress.mjs collect`); `progress.mjs log` only corrects it. Start agents
  through `delegate.mjs`: it skips blocked accounts and any account at or above
  its weekly reserve (default 90% used; rules in
  `~/.config/nexeloq-agents/config.json`, see `PROGRESS_AND_USAGE.md`).
- One bug = one GitHub issue = one branch from the latest `main` = one PR.
  Do not bundle unrelated fixes. Do not branch from long-lived feature branches.
- Keep a PR at roughly 300 changed lines of handwritten code or less (generated
  files, lockfiles and migrations excluded). Split larger work into sequential
  PRs listed in the same roadmap row.
- Every bug fix includes a regression test that fails before the fix and passes
  after it.
- Every issue and PR states an acceptance scenario: concrete steps on the test
  database and an authorized test channel, and the expected result. The PR
  states how it was verified (commands run, scenario result). Use the templates
  in `.github/`.
- After the PR is merged and the scenario passes, update the task status and
  links in its `tasks/` file only (in the PR itself, or in the next PR if the status
  can only change after merge).
- Merge and deploy outside publication windows: do not merge to `main` within 30
  minutes before or after a scheduled ad or VP publication. Run
  `node tools/agents/merge-window.mjs` right before every merge and merge only on
  exit code 0; 1 means wait until the printed time, 2 means the check failed, so
  do not merge. Do not copy its output into a PR or issue: the repository is
  public. Only a PR where **every commit**, not just the final diff, touches
  nothing but `tasks/` and `docs/` is exempt: Railway looks at all pushed commits,
  so an already merged code commit left in a task-card branch still restarts the API.
- Web hosting: `www.nexeloq.com` and `groshly.nexeloq.com` run on Railway and
  deploy from `main` by themselves. The apex `nexeloq.com` redirect remains on
  Vercel until the Railway migration (nexeloq-tasks#230). Before changing DNS,
  attach the domain on Railway, validate the DNS route and test the redirect
  rule; preserve existing DNS records and a rollback plan. Verify HTTPS and the
  redirect after the switch. Keep both `vercel.json` files disabling automatic
  deployments while the projects exist; never delete the projects without the
  owner’s approval. Lag check: `node tools/agents/web-lag.mjs` (the dispatcher
  runs it and messages the owner after 60 minutes, or when `git fetch` fails two
  passes in a row; the reasons are in `dispatch.log`). Urgent manual deploy: deploy
  the latest commit of the web service in Railway.
- Rollback: redeploy the previous successful deployment in Railway, then revert
  the PR on `main`. Record the incident in the task's issue.

## Autonomy

The owner does not merge, review or accept by hand. Agents merge their own PRs
when CI is green and the cross-provider review passed (outside the ±30 minute
publication window), accept the task as described in "Acceptance: local first",
clean up test records and close the task.

## Acceptance: local first

Owner decision 2026-12-15: testing must not wait for a production deploy. The
acceptance scenario of a task runs **before the merge**, locally, and the result
is written in the PR ("how it was verified"). After the merge only a cheap smoke
check on prod remains.

**Default (local acceptance):** run the scenario on the local stack (Docker
PostgreSQL on `localhost:5433`, `LOCAL DATABASE` badge, never
`DATABASE_URL_PRODUCTION`) on unique ports so other dev servers are not touched,
or through the e2e owner flows (`pnpm test:e2e`, CI job `e2e-owner-flows`). Create
test records with a unique marker, record the IDs, delete them, check they are gone.
Telegram sending, MTProto sessions and publication workers stay disabled locally;
what they would do is covered by the unit/integration tests plus the regressions in
`docs/telegram/PUBLICATION_RELIABILITY.md`. Result `done` needs: green CI, review (when
required), the local acceptance recorded in the PR and the task file, and after the
merge the prod smoke: deploy `version` from `/api/health` contains the PR commit
(`git merge-base --is-ancestor`) and the app opens. A task accepted this way gets
`done` directly, there is no waiting `accepting` step and no separate prod verifier.

**Local preview for the owner (task 180, owner decision 2026-12-15).** The owner
looks at the local Nexeloq (`pnpm dev:ai-posting`, `http://localhost:3310`) while
the agents work, so a change the owner can see (UI, reports, AI-posting behavior)
reaches that stack **in parallel with the normal path, not before it and not after
the owner's "ok"**. As soon as the executor has pushed the branch it runs
`pnpm dev:ai-posting:preview -- <branch|PR#>` (merges into the permanent
`local-preview` worktree the hot-reload stack runs from; a conflict is rolled back
with a clear error) and reports "visible at http://localhost:3310". Then CI, the
other provider's review and the merge to main go on automatically, **without
waiting for the owner**; the preview follows `origin/main` by itself (every 5
minutes, or `--refresh`; `pnpm dev:ai-posting:preview:reset` resets it). If the
owner objects later, it is a new task or a revert. Nothing in this changes the
prod-acceptance classes below, the publication rules or the secret/DB rules: the
preview never touches the copy's database or production.

**A step production cannot show** (owner 2026-12-29: review must not stall). The
verifier first tries to create the data in `Test`. A step that stays impossible
(injected failure or timeout, no Telegram client, more test channels than exist,
missing external data) is covered locally on the deployed SHA: by tests of that
behaviour, or by the local stack only if it really runs the step (Telegram sending
and publication workers are disabled there). Only the impossible step is replaced;
every step production can show must still pass there. The task is then closed and the closing comment
names every step checked only locally. A found bug, a failing test or a step that
nothing covers keeps the task open.

**Prod acceptance stays mandatory (then `accepting` until an agent checks it on the
`Test` workspace with test channels, as in "Production publication test cleanup")
for tasks that touch:**

- scheduling, claims, transport or publication of ads and VP (critical rule above);
- Telegram bot or MTProto integrations and webhooks;
- migrations with backfills or changes that depend on production data volume;
- money, payments, balances and debts (check on the test account, never the
  owner's personal data);
- deployment, Railway, environment variables, cron and other infrastructure.

If the local stack cannot reproduce the scenario (missing integration), say so in the
PR and treat the task as one of the prod classes above. The owner's working
workspace and personal Groshly are never test targets.
Never stop a pipeline to wait for the owner on a process question; pick the
recommended option and report it.

## Model routing and delegation

Development runs in T3 Code with Claude and Codex threads side by side. Full
rules: `docs/agents/MULTI_AGENT.md`.

- Standard tasks use Terra medium first and Opus medium as fallback for every
  kind. Complex tasks use Terra high then Opus high; quick tasks use Luna then
  Haiku. Reviews prefer a different provider from the author. Sonnet and Fable
  are prohibited; see `docs/agents/MULTI_AGENT.md` for the full routing policy.
- Hand work to another agent with `node tools/agents/delegate.mjs run`, not by
  doing it all in one thread. It picks the model, starts a T3 thread in its own
  worktree from `origin/main`, and falls back to the other provider when one is
  out of usage.
- A handed-off task is self-contained: goal, files, acceptance scenario, tests.
  One task = one branch = one PR. Review comes from the other provider than the
  author; with `claudeReviewOnly: true` in `~/.config/nexeloq-agents/config.json`
  (owner 2026-12-27, while Claude has more limit than Codex) it is always a fresh
  Claude thread, also for work written by Claude.
- When the owner sends any short "go" message («продолжай», «начинай»,
  «приступай», "go"), act as coordinator: take the whole pool of ready tasks in
  `tasks/`, launch every independent one in parallel through
  `delegate.mjs` (up to 6 active executors), report, and keep refilling the
  pipeline as executors report back. Steps: `docs/agents/MULTI_AGENT.md`,
  section «Команда запуска».
- `tools/agents/*` is development-only tooling and must never be wired into
  application runtime.
- Owner wishes about process, reports and limit use live in
  `docs/agents/OWNER_WISHES.md`; per-model findings in
  `docs/agents/MODEL_LEARNINGS.md`. Coordinators read both before launching and
  record new wishes there the same day.

## Architecture workflow

- For features touching frontend and backend, the main Codex agent acts as tech lead/integrator.
- First define the end-to-end flow and API contract, then split implementation by non-overlapping files.
- Backend and frontend agents must not independently invent different request/response shapes.
- Parallel write agents must never edit the same files.
- Significant refactors use `docs/refactoring/PROJECT_REFACTOR_EXEC_PLAN.md` and update progress as work lands.
- After implementation, the tech lead verifies integration, workspace isolation, query invalidation, tests and docs.
- Architecture-foundation/refactor tasks start with Grace Explorer read-only analysis and finish with Turing Review read-only integration review. The main agent owns final boundary decisions.
- Significant performance/refactor work follows this read/write lifecycle: Grace Explorer maps actual runtime paths; Knuth Performance audits cost and scaling; Parnas Structure checks existing file-size boundaries before edits; the main integrator fixes contracts and assigns non-overlapping backend/frontend files to Linus Backend and Ada Frontend; Parnas reruns the structural check; Turing Review performs the final read-only integration review.
- Grace, Knuth, Parnas and Turing are development-only, read-only agents. They must not become application processes, add production telemetry, or create Neon/Railway work. Knuth recommendations remain subject to `docs/runtime-cost-efficiency.md` and `docs/frontend-cache-efficiency.md`; Parnas uses `scripts/quality/check-architecture.mjs` and never raises a threshold or shrinking-only baseline.

## Product boundaries

- Read `docs/architecture/PRODUCT_BOUNDARIES.md` before adding or moving a product, consumer application, bot application, cross-product import, shared abstraction, configuration access, or architecture exception.
- A consumer application owns its behavior, API/use cases, UI/presentation, state/query layer, localization, and Telegram-specific presentation. Its surfaces may share code inside that application boundary.
- `telegram-bots/core` is platform infrastructure and must not import consumer-product implementation. `telegram-bots.module.ts` may compose products through stable providers/ports.
- Internal Finance and consumer Finance are separate products. Do not share their implementation paths automatically because their concepts or names overlap.
- Product-to-product UI, services, hooks, state, presenters, query behavior, localization, and business-rule imports are forbidden. Reuse stable contracts and technical infrastructure; extract a neutral helper only after two real use cases prove identical semantics.
- Do not add architecture exceptions as ordinary feature work. Existing exact exceptions are shrinking-only and name their reason/removal slice; the completed Consumer Finance boundary has no import exceptions.

## Reuse before creation

Before adding a selector, picker, modal, table, form field, metric card, chart wrapper, page header, query hook or API type, search for existing implementations:

- `rg "function .*Select|const .*Select|MultiSelect|CustomSelect" apps/web/src`
- `rg "DateInput|DateRangeInput|Picker|Modal|Table|PageHeader|Metric" apps/web/src`
- `rg "queryKey:|invalidateQueries|useQuery|useMutation" apps/web/src`
- `rg "export type|export interface" packages/shared/src apps/web/src/lib apps/api/src`
- `rg "PrismaService|workspaceId|WorkspaceService" apps/api/src`

Prefer existing primitives, `apps/web/src/lib/query-keys.ts`, shared contracts and Telegram adapters over local duplicates, except where a documented consumer product owns its visual and query layer.

## Code knowledge graph

- For unfamiliar modules, architecture questions, callers, or cross-file flows, query the local Graphify MCP graph before tracing manually. Use ordinary code search for simple, local tasks.
- Before substantial refactors, check graph dependencies and downstream impact. Treat graph results as navigation evidence, not proof of runtime behavior; verify relevant source and tests.
- The source graph is in ignored `graphify-out/`. Build/update it with `pnpm graph build` or `pnpm graph update`. For continuous updates during a coding session, start `pnpm graph watch` in a terminal; it refreshes Graphify's `graph.json`, `graph.html`, and report for code changes. Stop it with Ctrl+C when finished.
- Open Graphify's built-in visualization by opening `graphify-out/graph.html`, or run `pnpm graph serve` and visit `http://localhost:8000`.
- The project-local Graphify MCP server reads `graphify-out/graph.json`; reload trusted project configuration in Codex after the initial graph build so its tools become available. Do not add the graph, watcher, or MCP server to API/web runtime services.

## Required reading

- Frontend tasks: `apps/web/AGENTS.md`, `docs/design-system/BRAND_GUIDE.md`, `docs/design-system/SERVICE_DESIGN_RULES.md`, `docs/design-system/COMPONENT_CATALOG.md`, `docs/frontend-cache-efficiency.md`.
- Backend tasks: `apps/api/AGENTS.md`, the relevant domain module, Prisma schema and existing tests.
- Shared contract tasks: `packages/shared/AGENTS.md`, backend DTO/controller and frontend API client usage.
- Cross-stack tasks: shared contracts, frontend API client, controller/DTO, relevant query keys and invalidation paths.
- Any production implementation that can create runtime work: `docs/runtime-cost-efficiency.md`.
- Product/application boundaries or architecture checks: `docs/architecture/PRODUCT_BOUNDARIES.md` and `docs/refactoring/PROJECT_REFACTOR_EXEC_PLAN.md`.

## Critical publication business rule

Advertising and mutual promotion (VP) publication deadlines are revenue-critical.
Once accepted, the stored instant and target channels are the delivery contract.
Analytics capture, identity repair, deletion, notifications and unrelated jobs must
never gate or hold the publication lane. Preserve per-post atomic claims and
reconcile uncertain remote outcomes before retrying; never release a live send
merely because a waiting timeout elapsed. Changes to scheduling, Telegram
transport, claims or publication must run the deadline regressions described in
`docs/telegram/PUBLICATION_RELIABILITY.md`. Never claim guaranteed delivery during
Telegram outages or claim a fix is live until its deployed version is verified.

## Production publication test cleanup

Test only in the separate Nexeloq **test workspace** (workspace named `Test`) and
only on test channels connected there (the former «ForTest» tab). The owner's
working workspace receives no test records (ads, VP, deals, posts, links): they
distort analytics and the calendar. Test on the working workspace only when the
owner explicitly said, for that task, to do it right there.

How to sign in (names only, never print values): `.env.users` holds the logins;
the test workspace uses the separate user `Test Agent (workspace Test only)`
(role admin, member of `Test` only, created 2026-12-17 at the owner's request).
Never sign in as `Main Account Matvii` for tests: the owner's own sessions and
data stay untouched. API base
`https://telegram-system-api.up.railway.app/api`; select the workspace with the
`x-workspace-id` header (the id is noted in `.env.users`, comment «test workspace
Nexeloq»). Read credentials inside the executing process, never in argv. For a signed-in
prod browser run `tools/agents/nexeloq-test-login.mjs`: [NEXELOQ_TEST_LOGIN.md](NEXELOQ_TEST_LOGIN.md). The
T3 preview browser has a separate profile: use `--preview-file` and the preview
instructions in that document to sign in as Test Agent, then remove the temporary
file. Never print its contents or put credentials in argv or URLs. The
test MTProto account (@tgManage770) must be connected in `Test`; if it is not,
request the phone and login code from the owner via `request_secret`.

Use a unique fixture marker (`ZZ-<task>-<date>`); mark every created record as test and delete it right after the task's check. Record the IDs of
every test ad, VP, placement, Telegram message and invite link as they are
created. Remove the test records and remote artifacts through the normal
application flows, then verify that they are gone before handing off. This is mandatory after every
test on production: an agent never leaves a test VP, ad or placement it
created behind. If remote
cleanup fails, retain the exact IDs for retry and report the outstanding items.

**Owner decision 2026-12-20 (clarifies the rules above):**
- CRM chat tests may run in the Business workspace, but only in the conversation
  with the owner's own account `matviikpr`; alternatively pull a few chats through
  the connected MTProto account into `Test` (for example a chat with @tgManage770).
  Unique marker, record created IDs, clean up after the check.
- The MTProto account is already connected to `Test`; bot tokens and the
  account used for the second Groshly user are in `.env` / `.env.users`. Read them
  in-process, never print, and do not ask the owner for them.
- Posts for tests (publication, AI posts, scheduling) are written in the `Test`
  workspace.
- When only the owner can unblock a task (real access, a Telegram login code,
  a decision), the coordinator emails the owner with a link to the thread and the
  exact action; executors report the blocker in the PR and keep going.

**Groshly (owner decision 2026-12-15):** tests, acceptance runs and fixtures go
only through the test admin account from `.env.users` (names only, never print
credentials). Never create test transactions, debts, subscriptions or categories
in the owner's personal Groshly account: they distort the owner's real balances
and debts. If a test record ever lands there, delete it by marker (`ZZ-*`)
through the app, record the IDs and check that balances and debts reconcile.
Agents sign in to prod Groshly as that account with `tools/agents/groshly-test-login.mjs`: [GROSHLY_TEST_LOGIN.md](GROSHLY_TEST_LOGIN.md).
For T3 preview use `--preview-bridge` and the preview instructions there; verify
the test admin and confirm the login message was removed before testing.

## Runtime cost efficiency

- Read and apply `docs/runtime-cost-efficiency.md` before adding production timers, cron jobs, polling, logging, persistence, external calls, or frontend refetching.
- Before hand-off, explicitly check idle polling, unchanged-state writes, 100-channel behavior, batching/N+1, retention, Neon sleep impact, and Railway CPU/RAM/network baseline.

## Before changing code

### Secret handling — mandatory

- Never print secrets, database connection strings with credentials, tokens, or complete environment/configuration files. Report only variable names, redacted metadata, status codes, or comparison results.
- Never place passwords or credential-bearing URLs in command-line arguments, shell interpolation, tool-call text, process listings, screenshots, logs, patches, commits, or generated reports. Do not use `ps` with command arguments when a process may carry secrets.
- Read credentials inside the executing process from approved environment/configuration sources. For database tools, use a private credential file or supported environment input; never a password-bearing `--dbname` argument.
- Capture and redact third-party tool responses before displaying them. Rotation tools may return passwords: keep these in memory and transfer them through a protected channel without displaying plaintext.
- Before credential rotation, inventory consumers; update their secrets, deploy/restart as required, verify new authentication and rejection of the old credential, and check application health. Rotating access does not require copying or replacing business data.
- Secret-bearing local files must be ignored by Git and restricted to the current user. Remove temporary secret material after verification. Never claim that historical chat/tool output was deleted unless deletion was actually verified.

1. Read neighboring files before editing.
2. Find usages with `rg`.
3. Check existing tests around the behavior.
4. Check whether a shared abstraction already exists in `packages/shared`, `apps/api/src/telegram/shared`, `apps/web/src/lib`, or `apps/web/src/providers`.
5. Review `git status` and relevant `git diff`.
6. Never destroy or overwrite the user's uncommitted changes. Changes are allowed when contracts and tests are updated with them.
7. If you temporarily start local dev servers or background processes for verification, stop them before handoff and mention that they were stopped.

## Change classification

### Local UI fix

- Read the page, nearby component, and shared primitive/provider it depends on.
- Run: `pnpm --filter web lint`, `pnpm --filter web typecheck`.
- Add or update a component test when behavior is user-visible.

### Domain feature

- Read controller, service, Prisma usage, and shared types.
- Add happy path, failure path, and regression coverage.
- Run: `pnpm --filter api test -- --runInBand`, `pnpm --filter api build`.

### Schema/API change

- Update Prisma schema, migration, API types, and shared contracts together.
- Remove the old path after migration instead of keeping two long-lived contracts.
- Run: `pnpm db:generate`, API tests/build, and web typecheck if the response shape is consumed there.

### Cross-cutting frontend behavior

- Implement in one shared layer, not page-by-page.
- Prefer `src/providers`, `src/lib`, or reusable `src/components`.
- Add a contract/component test and repo-wide search for the old pattern.

### Telegram integration

- Change Telegram-specific behavior in `apps/api/src/telegram/shared` or one shared service layer.
- Do not duplicate entity-resolution or parsing logic per operation.
- Add realistic failure coverage, not only happy path.

### Financial calculation

- Keep formulas centralized and observable.
- Add boundary tests and at least one regression test for the bug being fixed.

### Migration/refactor

- Refactors are allowed when contracts stay explicit and duplicate paths are removed.
- Do not mix unrelated cleanup into the same change.
- Run repo-wide usage search before and after.

## Cross-cutting rule

If behavior must work "across the site", do not patch multiple pages separately.

1. Find the shared layer.
2. Implement behavior there.
3. Remove local duplicates.
4. Add contract/component tests.
5. Run repo-wide search for the old pattern and clean it up.

## Workspace-local modal drafts

- Browser-local modal/form drafts use the canonical `useWorkspaceModalDrafts`
  session, `workspace-modal-drafts` storage codec, and `ModalDraftPicker`.
- Feature code supplies only its stable namespace, value/seed, normalization,
  meaningfulness, preview metadata, restore mapping, and successful-submit
  cleanup. It must not implement its own localStorage draft lifecycle.
- Before adding modal drafts, search for the canonical hook and picker. Multiple
  drafts, Continue/Delete/Create new, autosave, and workspace isolation must
  retain the shared UX semantics. See
  `docs/design-system/MODAL_DRAFTS.md` for the integration contract.

## System Bot website post import

- Website-driven System Bot post capture always uses the canonical shared post-import API and `useTelegramSystemBotPostFlow` with mode `single` or `multiple`.
- Feature-specific System Bot post-import endpoints, workflow kinds, transport adapters, and preview URLs are forbidden unless a separate architecture decision proves different capture semantics.
- Consumer features own only what happens after capture: draft placement, channels, slots, scheduling, validation, and domain persistence. See `docs/external-integrations/system-bot-post-import.md`.

## Emoji and icon architecture

- Display emoji/icons through the shared `ResolvedEmoji` contract and frontend `IconAvatar`.
- Backend entity responses must include resolved display data (`iconPresentation` or `avatarPresentation`) whenever the frontend needs to render an icon/avatar.
- Frontend lists, cards, tables and headers must not make `/icons/:id` requests only to render an existing entity. See `docs/emoji-architecture.md`.

## API read models

- Prisma models are not API contracts. Collection/read endpoints should use explicit purpose-built selects or mappers instead of returning full nested Prisma relations by convenience.
- List and detail endpoints may use different read models. Use compact relation summaries for nested display data, and keep heavy media/config/technical fields out of collections unless the use case needs them.
- Do not remove useful nested display data only to create frontend HTTP joins or N+1 requests. Response shaping must preserve workspace isolation, required presentation fields, and DB query performance.

## Tests required

- Every new feature needs a happy path.
- Add at least one realistic failure path.
- Add a regression test for the reported bug.
- Cover boundary cases.
- Do not create fixtures tied to one hardcoded user input, title, invite hash, or ID.
- Prefer observable behavior over only asserting that a mock was called.

## Definition of done

A change is not done until:

- backend/frontend/shared contracts are synchronized where relevant;
- loading/error/empty states are handled for user-visible UI;
- query invalidation uses shared key factories where possible;
- authorization and workspace isolation are checked;
- tests exist;
- relevant lint/typecheck/build commands are run and results are reported;
- usages were checked;
- shared types are updated where needed;
- error paths are handled;
- duplicate implementations are removed;
- documentation is updated when a new pattern appears;
- runtime-cost impact is assessed for production work, including idle behavior, recurring work, retention and the 100-channel estimate;
- manual QA steps are written in the final handoff.

## File-size policy

- Do not create new god files.
- Target handwritten production files at 100-400 lines.
- `pnpm architecture:check` warns above 500 lines and enforces hard policy above 800 lines.
- App Router `page.tsx` files must trend below 300 lines and should only read params/search params and render feature containers.
- API compatibility facades must trend below 400 lines; type barrels/index files below 250 lines; UI barrels below 150 lines.
- Existing files above these limits are transitional debt only. They are tracked in `scripts/quality/check-architecture.mjs` as shrinking-only baseline entries and must never grow.
- Legacy ceilings must equal the current violation size. When debt shrinks, lower or remove the stale ceiling in the same change; the checker fails stale allowances so files cannot silently regrow.
- `ARCHITECTURE_STRICT=1 pnpm architecture:check` is the final gate: no transitional baseline, no god-file exceptions.
- Significant refactors must reduce or remove transitional baseline entries instead of adding new ones.
- When touching a file over the limit, consider a local cohesive extraction, but do not mix unrelated mass refactors into small features.
- Run `pnpm architecture:check` after architecture-sensitive changes.

## No overengineering

- Do not add an abstraction for one trivial use.
- Do not build a generic framework without at least two real use cases.
- Do not run unrelated refactors while implementing a feature.
- Do extract a shared layer when behavior is already duplicated or clearly cross-cutting.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- Every agent starts from the graph: in a fresh worktree run `node tools/agents/graph.mjs seed` first (clones the canonical origin/main graph). Token spend per task must shrink over time; see `docs/agents/MULTI_AGENT.md` section «Граф и расход токенов».
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.

## Release checks and AI expenses

- Run `pnpm release:check` before a production release.
- New AI expenses are recorded in production. Local AI expense synchronization
  is not a release prerequisite.
- Do not bypass the AI guard in `db:snapshot:refresh`. Restart old local API
  processes so they use the snapshot admission lock before refreshing.
- UNKNOWN usage stays an unresolved reserve until normal provider reconciliation;
  do not invent an actual cost.
- See `docs/local-development-database.md` for workspace mapping and recovery.


## Agent skills

Skills in `.claude/skills` (Codex: `.codex/skills`), index
`.claude/skills/README.md`. Tracker: `tasks/*.md`, see
`docs/agents/issue-tracker.md`. Domain docs: `GLOSSARY.md` + `docs/adr/`, see
`docs/agents/domain.md`. Reviewers apply `docs/agents/CODING_STANDARDS.md`.
