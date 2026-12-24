# Classic design comparison

`pnpm qa:design-compare` proves that a redesign branch did not change the classic
design (SPEC `docs/design-system/nexeloq-v2/SPEC.md`, section 1).

```sh
createdb e2e_design_compare
E2E_DATABASE_URL="postgresql://<user>@127.0.0.1:5432/e2e_design_compare" pnpm qa:design-compare
```

- Only a localhost `e2e_*` database is accepted. The schema is deployed to it, a
  synthetic workspace is created and deleted afterwards. No Telegram credentials.
- Builds API and web of the base (`--base`, default `origin/main`; fetch it
  first) in a temporary worktree, kept and reused while the commit is the same,
  and of this branch. Each web talks to the API of its own commit (web 3000/3001,
  API of this branch 4000 or `E2E_API_PORT`, API of the base the next port), both
  on the same rows. The base API runs on this branch's schema, so a migration
  that breaks it shows up as a failure. The browser clock is frozen to the same
  moment on both sides.
- Every section and detail page at 1440 and 390 px (`scripts/qa/design-compare/lib/pages.mjs`).
  A page is shot once it stops changing (never stopping is a failure, as is a
  missing v2 picture); a mismatch is shot again up to twice.
- Prints `different pixels / width / path` and exits 1 naming the pages. Also
  writes `diff/` (both pictures of each mismatch) and `v2-light/`, `v2-dark/`
  (the new design) to `--out`, which must be outside the repository (default: the
  temp folder).

Options: `--only /finance` (repeatable), `--skip-build` (this branch is already
built for the same API port), `--no-v2`, `--base <ref>`, `--out <dir>`.
Needs Google Chrome (`QA_CHROMIUM_EXECUTABLE`).
