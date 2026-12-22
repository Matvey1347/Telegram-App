export type AutopilotReportErrors = {
  errorCount: number;
  /** How many of the errors happened while putting a ready post into the schedule. */
  schedulingErrorCount?: number;
  /** Classified codes; anything without a phrase below is counted but never printed. */
  errorCodes?: string[];
};

const SCHEDULING_REASON = 'не удалось поставить пост в расписание';

// PUBLICATION_FAILED and PLANNING_FAILED are absent on purpose: generation can produce them too,
// so only schedulingErrorCount proves a scheduling failure.
const reasons = new Map([
  ['AI_BUDGET_OR_QUOTA', 'лимит или бюджет AI'],
  ['AI_API_UNAVAILABLE', 'AI недоступен'],
  ['AI_AUTOMATIC_DISABLED', 'автоматический AI недоступен'],
  ['IMAGE_GENERATION_FAILED', 'изображение не создано'],
  ['GENERATION_FAILED', 'генерация не удалась'],
  ['PUBLICATION_PLAN_REQUIRED', 'нет плана публикаций'],
]);

function schedulingOnly({
  errorCount,
  schedulingErrorCount = 0,
}: AutopilotReportErrors) {
  return errorCount > 0 && schedulingErrorCount >= errorCount;
}

/** `Ошибок планирования · 1` when every failure is a scheduling one, otherwise `Ошибок · N`. */
export function autopilotErrorCountText(...rows: AutopilotReportErrors[]) {
  const failed = rows.filter(({ errorCount }) => errorCount > 0);
  const label =
    failed.length && failed.every(schedulingOnly)
      ? 'Ошибок планирования'
      : 'Ошибок';
  return `${label} · ${failed.reduce((total, { errorCount }) => total + errorCount, 0)}`;
}

/** The count with short reasons from a fixed list: no raw messages, links or IDs. */
export function autopilotErrorText(row: AutopilotReportErrors) {
  const known = [
    ...(row.schedulingErrorCount ? [SCHEDULING_REASON] : []),
    ...(schedulingOnly(row)
      ? []
      : (row.errorCodes ?? []).flatMap((code) => reasons.get(code) ?? [])),
  ];
  const reason = row.errorCount ? [...new Set(known)].join(', ') : '';
  return `${autopilotErrorCountText(row)}${reason ? ` · ${reason}` : ''}`;
}
