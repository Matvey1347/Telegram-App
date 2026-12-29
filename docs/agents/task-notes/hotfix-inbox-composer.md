# CRM: выровнять поле ввода сообщения на телефоне

Issue: https://github.com/Matvey1347/nexeloq-tasks/issues/248

## Scope
Mobile/PWA CRM inbox message composer layout only.

## Acceptance
- At 390px, the composer has even left/right/bottom spacing with safe-area handling.
- Message text and icons share a centered horizontal line.
- Works with light/dark theme and keyboard open/closed.
- Regression test covers the composer row and its safe-area behavior.

## Verification
- CRM composer and glass tests.
- Web typecheck and lint on changed files.
- Manual browser acceptance at 390px, both themes, keyboard open and closed.


## Verification result

390px local harness measurements and screenshots are recorded in docs/agents/evidence/inbox-composer-2026-12-29. Keyboard opening was simulated with a reduced viewport and focused editor.
