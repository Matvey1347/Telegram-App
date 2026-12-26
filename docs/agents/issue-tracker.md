# Issue tracker (for the engineering skills)

Read by `/to-spec`, `/to-tickets`, `/code-review` and executors.

> With `"issueQueue": true` in `~/.config/nexeloq-agents/config.json` the queue is
> the Issues of `Matvey1347/nexeloq-tasks` with the label `queue` and status lives in their labels:
> `docs/agents/ISSUES_WORKFLOW.md`. The rules below apply to `tasks/` until then.

- **Work items live in `tasks/<id>-<slug>.md`** (front matter: `id`, `title`,
  `project`, `stage`, `status`, `order`, `depends`, `estimate`, `origin`).
  This is the single queue; the dispatcher launches from it. Rules for ids,
  order and statuses: `docs/agents/PROGRESS_AND_USAGE.md` §1.
- **A ticket = one task file.** `/to-tickets` writes one file per ticket with
  the next free id, `status: queued`, `depends: [<ids of blocking tasks>]`
  (blockers first), the same `project`/`stage` as the parent and an
  `estimate` in points. The body holds "What to build", the acceptance
  scenario (test channel/DB, expected result) and the tests to add. Then run
  `node tools/agents/progress.mjs roadmap`.
- **A spec** (`/to-spec`) is a task file too (`status: queued`, body = spec)
  with its tickets depending on nothing and referencing it in `links:`; or,
  for big work, a GitHub issue linked from the task file.
- **GitHub issues/PRs**: `Matvey1347/Telegram-App`, via `gh api` (REST).
  One bug = one issue = one branch from the latest `main` = one PR.
  Executors reference the task id in the branch (`r<id>-…`) and PR title
  (`R<id> · …`); `/code-review` finds the spec by that id in `tasks/`.
- **Frontier** = queued tasks whose `depends` are all `accepting`/`done`;
  `tools/agents/dispatch.mjs` launches exactly that set.
- Triage labels are not used; status lives in the task file.
