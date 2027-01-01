"use client";
import type { ReactNode } from "react";
import { Check, X } from "lucide-react";
import type {
  AgentPlanDecision,
  AgentPlanItemView,
} from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import { formatDate } from "@/lib/date-format";
import { useAgentsText } from "./use-agents-text";
import { type PlanAgentKey, useAgentPlan } from "./use-agent-plan";

/** Suggestions of an agent. The owner's click is what starts anything. */
export function AgentPlan({
  agentKey,
  workspaceId,
  stopped,
  reportId,
}: {
  agentKey: PlanAgentKey;
  workspaceId: string;
  stopped: boolean;
  /** The last finished report: the plan comes with it. */
  reportId?: string;
}) {
  const { t, locale } = useAgentsText();
  const { query, items, isPending, isError, decide } = useAgentPlan(
    workspaceId,
    agentKey,
    reportId,
  );
  const button = (
    item: AgentPlanItemView,
    decision: AgentPlanDecision,
    text: string,
  ) => (
    <Button
      variant={decision === "REJECT" ? "secondary" : "primary"}
      disabled={
        isPending ||
        (stopped && decision === "ACCEPT" && item.command !== null)
      }
      aria-label={`${text}: ${item.title}`}
      onClick={() =>
        decide(
          item.id,
          decision,
          decision === "ACCEPT" && item.command !== null,
        )
      }
    >
      {decision === "REJECT" ? (
        <X aria-hidden="true" />
      ) : (
        <Check aria-hidden="true" />
      )}
      {text}
    </Button>
  );
  const group = (
    title: string,
    rows: AgentPlanItemView[],
    actions: (item: AgentPlanItemView) => ReactNode,
  ) =>
    rows.length ? (
      <div>
        <h5 className="text-sm font-medium text-neutral-300">{title}</h5>
        <ul aria-label={title} className="divide-y divide-neutral-800">
          {rows.map((item) => (
            <li key={item.id} className="space-y-2 py-3 text-sm">
              <PlanText item={item} />
              <div className="flex flex-wrap gap-2">{actions(item)}</div>
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  const decided = items.filter(
    ({ status }) => status === "DONE" || status === "REJECTED",
  );
  return (
    <section className="space-y-3">
      <header>
        <h4 className="font-semibold text-neutral-100">{t("plan")}</h4>
        <p className="text-xs text-neutral-400">{t(agentKey === "sales" ? "planNoteSales" : "planNote")}</p>
      </header>
      {query.isError ? (
        <p role="alert" className="text-sm text-rose-300">
          {t("planError")}
        </p>
      ) : query.isSuccess && !items.length ? (
        <p className="text-sm text-neutral-400">{t("planEmpty")}</p>
      ) : null}
      {isError ? (
        <p role="alert" className="text-sm text-rose-300">
          {t("planFailed")}
        </p>
      ) : null}
      {group(
        t("planWaiting"),
        items.filter(({ status }) => status === "PROPOSED"),
        (item) => (
          <>
            {button(item, "ACCEPT", t(item.command ? "planStart" : "planAccept"))}
            {button(item, "REJECT", t("planReject"))}
          </>
        ),
      )}
      {group(
        t("planAccepted"),
        items.filter(({ status }) => status === "ACCEPTED"),
        (item) => (
          <>
            {button(item, "DONE", t("planDone"))}
            {button(item, "REJECT", t("planReject"))}
          </>
        ),
      )}
      {decided.length ? (
        <details className="text-sm text-neutral-400">
          <summary className="cursor-pointer text-blue-300">
            {t("planDecided")}
          </summary>
          <ul className="mt-1 space-y-1">
            {decided.map((item) => (
              <li key={item.id} className="break-words">
                {t(item.status === "DONE" ? "planDone" : "planRejected")}
                {item.decidedAt ? `, ${formatDate(item.decidedAt, locale)}` : ""}
                : {item.title}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function PlanText({ item }: { item: AgentPlanItemView }) {
  const { t } = useAgentsText();
  return (
    <div className="space-y-1">
      {item.kind === "THEORY" ? (
        <span className="rounded-full border border-sky-700 px-2 text-xs text-sky-300">
          {t("planTheory")}
        </span>
      ) : null}
      <p className="break-words font-medium text-neutral-100">{item.title}</p>
      <p className="whitespace-pre-line break-words text-neutral-300">
        {item.reason}
      </p>
      {item.evidence.length ? (
        <details className="text-neutral-400">
          <summary className="cursor-pointer text-blue-300">
            {t("evidence")}
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {item.evidence.map((line, index) => (
              <li key={index} className="break-words">
                {line}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
