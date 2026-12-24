"use client";
import { useState } from "react";
import { Undo2 } from "lucide-react";
import type { AgentChangeView } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import { formatDate } from "@/lib/date-format";
import { agentsApi } from "@/lib/features/operations/agents-api";
import type { AgentAct } from "./agent-card";
import { useAgentsText } from "./use-agents-text";

const PAGE = 5;
const STATUS = {
  TESTING: { text: "testing", tone: "border-amber-700 text-amber-300" },
  KEPT: { text: "kept", tone: "border-emerald-700 text-emerald-300" },
  REVERTED: { text: "reverted", tone: "border-neutral-700 text-neutral-400" },
} as const;

export function AgentChanges({
  changes,
  canManage,
  busy,
  act,
}: {
  changes: AgentChangeView[];
  canManage: boolean;
  busy: boolean;
  act: AgentAct;
}) {
  const { t, locale } = useAgentsText();
  const [shown, setShown] = useState(PAGE);
  return (
    <section className="space-y-2">
      <h4 className="font-semibold text-neutral-100">{t("changes")}</h4>
      {changes.length ? null : (
        <p className="text-sm text-neutral-400">{t("noChanges")}</p>
      )}
      <ul className="divide-y divide-neutral-800">
        {changes.slice(0, shown).map((change) => {
          const status = STATUS[change.status];
          return (
            <li
              key={change.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
            >
              <div className="min-w-0 space-y-1 text-sm">
                <p className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
                  <span className={`rounded-full border px-2 ${status.tone}`}>
                    {t(status.text)}
                  </span>
                  {[change.subjectTitle, formatDate(change.createdAt, locale)]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="break-words font-medium text-neutral-100">
                  {change.title}
                </p>
                <p className="break-words text-neutral-300">{change.reason}</p>
                {change.outcome ? (
                  <p className="break-words text-neutral-300">
                    {change.outcome}
                  </p>
                ) : null}
                {change.evidence.length ? (
                  <details className="text-neutral-400">
                    <summary className="cursor-pointer text-blue-300">
                      {t("evidence")}
                    </summary>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      {change.evidence.map((line, index) => (
                        <li key={index} className="break-words">
                          {line}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
              {canManage && change.status !== "REVERTED" ? (
                <Button
                  variant="secondary"
                  disabled={busy}
                  aria-label={`${t("revert")}: ${change.title}`}
                  onClick={() => act(() => agentsApi.revert(change.id))}
                >
                  <Undo2 aria-hidden="true" />
                  {t("revert")}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {changes.length > shown ? (
        <Button variant="secondary" onClick={() => setShown(shown + 10)}>
          {t("more")}
        </Button>
      ) : null}
    </section>
  );
}
