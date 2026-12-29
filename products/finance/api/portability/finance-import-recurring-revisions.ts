import { currency, decimal, exactKeys, fail, instant, object, oneOf, text, timezone, type AnyRow } from './finance-import-validation';

const fields = [
  'version', 'kind', 'name', 'amount', 'currency', 'accountId', 'accountName',
  'accountEmoji', 'categoryId', 'categoryName', 'categoryKey', 'recurrence',
  'intervalCount', 'anchorDay', 'anchorMonth', 'nextOccurrenceAt',
  'scheduleTimezone', 'note', 'necessity', 'status', 'effectiveAt',
];

function integer(value: unknown, path: string, min: number, max: number) {
  if (!Number.isInteger(value) || Number(value) < min || Number(value) > max)
    fail(path, `Expected an integer from ${min} to ${max}`);
}

export function validateFinanceRecurringRevisions(row: AnyRow, path: string): number {
  if (row.version != null) integer(row.version, `${path}.version`, 1, 2147483647);
  text(row.emoji, `${path}.emoji`, { optional: true, max: 2048 });
  if (row.revisions == null) return 0;
  if (!Array.isArray(row.revisions)) fail(`${path}.revisions`, 'Expected an array');
  if (row.revisions.length > 5000) fail(`${path}.revisions`, 'Too many revisions');
  const versions = new Set<number>();
  row.revisions.forEach((value, index) => {
    const revisionPath = `${path}.revisions[${index}]`;
    const revision = object(value, revisionPath);
    exactKeys(revision, revisionPath, fields);
    integer(revision.version, `${revisionPath}.version`, 1, Number(row.version ?? 1));
    const version = Number(revision.version);
    if (versions.has(version)) fail(`${revisionPath}.version`, 'Duplicate revision version');
    versions.add(version);
    oneOf(revision.kind, `${revisionPath}.kind`, ['CREATED', 'UPDATED', 'PAUSED', 'RESUMED', 'CANCELED', 'AMOUNT_APPLIED']);
    text(revision.name, `${revisionPath}.name`, { max: 120 });
    decimal(revision.amount, `${revisionPath}.amount`);
    currency(revision.currency, `${revisionPath}.currency`);
    text(revision.accountId, `${revisionPath}.accountId`, { max: 200 });
    text(revision.accountName, `${revisionPath}.accountName`, { max: 120 });
    text(revision.accountEmoji, `${revisionPath}.accountEmoji`, { optional: true, max: 2048 });
    for (const field of ['categoryId', 'categoryName', 'categoryKey', 'note'])
      text(revision[field], `${revisionPath}.${field}`, { optional: true, max: 500 });
    oneOf(revision.recurrence, `${revisionPath}.recurrence`, ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);
    integer(revision.intervalCount, `${revisionPath}.intervalCount`, 1, 3650);
    integer(revision.anchorDay, `${revisionPath}.anchorDay`, 1, 31);
    if (revision.anchorMonth != null) integer(revision.anchorMonth, `${revisionPath}.anchorMonth`, 1, 12);
    instant(revision.nextOccurrenceAt, `${revisionPath}.nextOccurrenceAt`);
    timezone(revision.scheduleTimezone, `${revisionPath}.scheduleTimezone`);
    oneOf(revision.necessity, `${revisionPath}.necessity`, ['UNSPECIFIED', 'REQUIRED', 'DISCRETIONARY']);
    oneOf(revision.status, `${revisionPath}.status`, ['ACTIVE', 'PAUSED', 'CANCELED']);
    instant(revision.effectiveAt, `${revisionPath}.effectiveAt`);
  });
  return row.revisions.length;
}
