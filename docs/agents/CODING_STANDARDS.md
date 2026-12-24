# Coding standards (read by the reviewer, not by the implementer)

Implementers read `AGENTS.md` and the files it points to (full rules: `docs/agents/ENGINEERING_RULES.md`). This file is for the
`/code-review` Standards axis. Mechanical rules belong in checks
(`pnpm architecture:check`, lint, typecheck, tests), not here; skip anything
a check already enforces.

Hard rules (cite them as violations):

1. **One shared layer.** Behaviour that must work "across the site" is
   implemented once (providers, `lib`, shared components, `telegram/shared`),
   never patched page by page. Duplicates of an existing selector, picker,
   modal, query hook or API type are violations (`docs/agents/ENGINEERING_RULES.md` → Reuse before creation).
2. **Contracts move together.** Prisma schema + migration + shared type +
   API DTO + web client in the same change; no long-lived second contract.
3. **Read models.** Collection endpoints use explicit selects/mappers, not
   full nested Prisma relations.
4. **Workspace isolation and authorization** on every new query/mutation.
5. **Publication lane.** Nothing gates or holds an accepted ad/VP
   publication; per-post atomic claims kept; uncertain remote outcomes
   reconciled before retry (`docs/telegram/PUBLICATION_RELIABILITY.md`).
6. **Money.** Formulas centralised; boundary tests and a regression test for
   the bug.
7. **Tests.** Regression test that fails before the fix; happy + realistic
   failure path; no fixtures tied to one hardcoded title, hash or id;
   observable behaviour over "mock was called".
8. **Runtime cost.** No new polling, timers, unchanged-state writes or N+1
   without the `docs/runtime-cost-efficiency.md` check.
9. **Secrets** never printed, logged, committed or passed in argv.
10. **Size.** PR ≲300 handwritten lines; no new god files (>400 lines
    target, 800 hard); `page.tsx` only reads params and renders a container.
11. **Product boundaries** (`docs/architecture/PRODUCT_BOUNDARIES.md`): no
    product-to-product UI/service/state/localization imports.
12. **Icons/emoji** via `ResolvedEmoji` + `IconAvatar`; no `/icons/:id`
    fetches just to render an entity.
13. **Modal drafts** via `useWorkspaceModalDrafts`; System Bot post import
    via `useTelegramSystemBotPostFlow` only.

Judgement calls: the Fowler smell baseline in `/code-review`, plus
"matches the surrounding module's style" and the glossary vocabulary
(`GLOSSARY.md`).
