"use client";
import { useState } from "react";
import type { AgentRunView } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/date-format";
import { type AgentsText, useAgentsText } from "./use-agents-text";

const PAGE = 5;

export function AgentReports({ runs }: { runs: AgentRunView[] }) {
  const { t, locale } = useAgentsText();
  const [shown, setShown] = useState(PAGE);
  return (
    <section className="space-y-2">
      <h4 className="font-semibold text-neutral-100">{t("reports")}</h4>
      {runs.length ? null : (
        <p className="text-sm text-neutral-400">{t("noReports")}</p>
      )}
      <ul className="divide-y divide-neutral-800">
        {runs.slice(0, shown).map((run) => (
          <li key={run.id} className="py-1">
            <details>
              <summary className="cursor-pointer space-y-1 py-2 text-sm">
                <span className="text-xs text-neutral-400">
                  {formatDateTime(run.completedAt ?? run.createdAt, locale)}
                  {run.dryRun ? ` · ${t("previewBadge")}` : ""}
                </span>
                <span className="block break-words font-medium text-neutral-100">
                  {run.title}
                </span>
                <span className="block break-words text-neutral-300">
                  {summary(run, t)}
                </span>
              </summary>
              {run.report?.sections.map((section, index) => (
                <div key={index} className="mb-3 space-y-1 text-sm">
                  <h5 className="font-medium text-neutral-200">
                    {section.title}
                  </h5>
                  <ul className="list-disc space-y-1 pl-5 text-neutral-300">
                    {section.items.map((item, line) => (
                      <li key={line} className="break-words">
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </details>
          </li>
        ))}
      </ul>
      {runs.length > shown ? (
        <Button variant="secondary" onClick={() => setShown(shown + 10)}>
          {t("more")}
        </Button>
      ) : null}
    </section>
  );
}

function summary(run: AgentRunView, t: AgentsText) {
  if (run.status === "QUEUED") return t("queued");
  if (run.status === "RUNNING") return t("running");
  if (run.status === "STOPPED") return t("runStopped");
  if (run.errorCode === "AI_SUBSCRIPTION_REQUIRED") return t("subscriptionRequired");
  return run.report?.summary ?? t("failed");
}
