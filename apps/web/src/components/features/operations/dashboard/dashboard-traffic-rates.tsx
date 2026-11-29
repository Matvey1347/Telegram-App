import type { DashboardTrafficSource } from "@telegram-system/shared";

export function DashboardTrafficRates({
  sources,
  t,
  count,
  percent,
}: {
  sources: DashboardTrafficSource[];
  t: (en: string, ru: string) => string;
  count: (value: number | null | undefined) => string;
  percent: (value: number | null) => string;
}) {
  const botRequests = sources.find(({ kind }) => kind === "BOT")?.requests;
  const inboundRequests = sources.reduce<number | null>(
    (total, { kind, requests }) =>
      kind === "BOT" || requests == null ? total : (total ?? 0) + requests,
    null,
  );
  const botRate =
    botRequests != null && inboundRequests != null && inboundRequests > 0
      ? (100 * botRequests) / inboundRequests
      : null;

  return (
    <section aria-label={t("Bot conversion", "Конверсия в бота")} className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
      <span className="text-neutral-300">{t("Bot conversion", "Конверсия в бота")}</span>
      <strong className="tabular-nums text-sky-200">{percent(botRate)}</strong>
      <span className="text-xs text-neutral-400">
        {count(botRequests)} {t("bot requests", "заявок через бота")} /{" "}
        {count(inboundRequests)} {t("measured inbound requests", "измеренных входящих заявок")}
      </span>
    </section>
  );
}
