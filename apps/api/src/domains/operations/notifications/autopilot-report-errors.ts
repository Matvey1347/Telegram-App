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
  ['AI_SUBSCRIPTION_STOPPED', 'подписка ChatGPT: лимит или ошибка'],
  ['AI_API_UNAVAILABLE', 'AI недоступен'],
  ['AI_AUTOMATIC_DISABLED', 'автоматический AI недоступен'],
  ['IMAGE_GENERATION_FAILED', 'изображение не создано'],
  ['GENERATION_FAILED', 'генерация не удалась'],
  ['TEXT_TOO_LONG', 'текст длиннее лимита Telegram'],
  ['PUBLICATION_PLAN_REQUIRED', 'нет плана публикаций'],
]);

function schedulingOnly({
  errorCount,
  schedulingErrorCount = 0,
}: AutopilotReportErrors) {
  return errorCount > 0 && schedulingErrorCount >= errorCount;
}

/** Use a scheduling subtotal when the report mixes failures from different stages. */
export function autopilotErrorCountText(...rows: AutopilotReportErrors[]) {
  const failed = rows.filter(({ errorCount }) => errorCount > 0);
  const total = failed.reduce((sum, { errorCount }) => sum + errorCount, 0);
  const scheduled = failed.reduce(
    (sum, { errorCount, schedulingErrorCount = 0 }) =>
      sum + Math.min(errorCount, Math.max(0, schedulingErrorCount)),
    0,
  );
  if (total > 0 && scheduled === total) return `Ошибок планирования · ${total}`;
  const subtotal = scheduled > 0 ? ` · из них ошибок планирования · ${scheduled}` : '';
  return `Ошибок · ${total}${subtotal}`;
}

/** The count with short reasons from a fixed list: no raw messages, links or IDs. */
export function autopilotErrorText(row: AutopilotReportErrors) {
  const known = [
    ...(row.schedulingErrorCount ? [SCHEDULING_REASON] : []),
    ...(schedulingOnly(row)
      ? []
      : (row.errorCodes ?? []).flatMap((code) => reasons.get(code) ?? [])),
  ];
  const reason = [...new Set(known)].join(', ') || 'причина не уточнена';
  return `${autopilotErrorCountText(row)}${row.errorCount ? ` · ${reason}` : ''}`;
}
