"use client";
import type { AgentReportGroupView } from "@telegram-system/shared";
import Link from "@/components/navigation/link";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/date-format";
import { useAgentsText } from "./use-agents-text";

const USUAL = "usual";

/** The owner chooses where every agent writes: as before or to the connected group. */
export function AgentReportGroup({
  group: { connected, state, failedAt },
  busy,
  onChoose,
}: {
  group: AgentReportGroupView;
  busy: boolean;
  onChoose: (chatId: string | null) => void;
}) {
  const { t, locale } = useAgentsText();
  const label = t("reportGroup");
  const value = state === "ON" && connected ? connected.chatId : USUAL;
  const change = (next: string) => {
    if (next !== value) onChoose(next === USUAL ? null : next);
  };
  const warning =
    state === "CHANGED"
      ? t("reportGroupChanged")
      : state === "ON" && failedAt
        ? `${t("reportGroupFailed")}: ${formatDateTime(failedAt, locale)}.`
        : null;
  return (
    <section className="space-y-2 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4">
      <h2 className="text-sm font-semibold text-neutral-300">{label}</h2>
      {!connected ? (
        <p className="text-sm text-neutral-400">
          {t("reportGroupNone")}{" "}
          <Link href="/settings/notifications" className="text-sky-300 underline">
            {t("reportGroupConnect")}
          </Link>
        </p>
      ) : (
        <>
          <div className="max-w-xl">
            <Select
              aria-label={label}
              frameLabel={false}
              value={value}
              disabled={busy}
              onChange={(event) => change(event.target.value)}
            >
              <option value={USUAL}>{t("reportUsual")}</option>
              <option value={connected.chatId}>
                {t("reportGroupOption")}
                {connected.title ? `: ${connected.title}` : ""}
              </option>
            </Select>
          </div>
          <p className="text-sm text-neutral-400">{t("reportGroupHint")}</p>
        </>
      )}
      {warning ? (
        <p role="alert" className="text-sm text-amber-300">
          {warning}
        </p>
      ) : null}
    </section>
  );
}
