# CRM-инбокс: запоминать выбранный статус и фильтры по workspace

Issue: https://github.com/Matvey1347/nexeloq-tasks/issues/249

## Scope
Remember the CRM inbox view per workspace and restore it on the next visit. Explicit URL filters take precedence; removed status keys fall back to All.

## Acceptance
- Restore status, tag, unread/archive filters and search on the next inbox open.
- Keep values isolated by workspace.
- An explicit URL filter wins over the stored view.
- Removed statuses fall back to All.
- Add regression tests for these cases.
