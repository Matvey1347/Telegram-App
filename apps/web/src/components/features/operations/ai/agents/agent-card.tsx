"use client";
import { useState } from "react";
import { ChevronDown, Eye, Play, RotateCw } from "lucide-react";
import type { AgentsOverview, AgentView } from "@telegram-system/shared";
import { Button, ToggleRow, FormField } from "@/components/ui/primitives";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/date-format";
import { agentsApi } from "@/lib/features/operations/agents-api";
import { aiDisplayMoney } from "../ai-format";
import { AgentChanges } from "./agent-changes";
import { AgentChat } from "./agent-chat";
import { AgentReports } from "./agent-reports";
import { AgentPlan } from "./agent-plan";
import { hasPlan } from "./use-agent-plan";
import { useAgentsText } from "./use-agents-text";

export type AgentAct = (start: () => Promise<AgentsOverview>) => void;

/** One line of the list; everything about the agent opens under it. */
export function AgentCard({
  workspaceId,
  agent,
  stopped,
  canManage,
  busy,
  refreshing,
  onRefresh,
  act,
}: {
  workspaceId: string;
  agent: AgentView;
  stopped: boolean;
  canManage: boolean;
  busy: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  act: AgentAct;
}) {
  const { t, locale } = useAgentsText();
  // The owner comes here to decide about the plan, so the lead agent is open at once.
  const [open, setOpen] = useState(agent.key === "lead" && canManage);
  const last = agent.runs.find(({ report }) => report)?.report?.summary;
  const [chosen, setChosen] = useState("");
  const subject = agent.subjects.some(({ key }) => key === chosen)
    ? chosen
    : "";
  const state = stopped
    ? "stopped"
    : agent.running
      ? "running"
      : agent.enabled
        ? "on"
        : "off";
  // A preview changes nothing, so it also works while the agent is off.
  const cannotPreview =
    busy || stopped || agent.running || !agent.subjects.length;
  const run = (dryRun: boolean) =>
    act(() =>
      agentsApi.run(agent.key, { subjectKey: subject || undefined, dryRun }),
    );
  const details = () => (
    <>
      <p className="text-sm text-neutral-300">
        {agent.description} {t("cost")}: {aiDisplayMoney(agent.monthCost)}.
      </p>
      {canManage ? (
        <>
          <ToggleRow
            label={t("enable")}
            checked={agent.enabled}
            disabled={busy || stopped}
            onChange={(enabled) =>
              act(() => agentsApi.setEnabled(agent.key, enabled))
            }
          />
          <details>
            <summary className="cursor-pointer text-sm text-blue-300">
              {t("manual")}
            </summary>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
              {agent.subjects.length > 1 ? (
                <FormField as="label" className="sm:w-72" label={t("scope")}>
                  <Select
                    value={subject}
                    onChange={(event) => setChosen(event.target.value)}
                  >
                    <option value="">{t("allSubjects")}</option>
                    {agent.subjects.map(({ key, title }) => (
                      <option key={key} value={key}>
                        {title}
                      </option>
                    ))}
                  </Select>
                </FormField>
              ) : null}
              <Button
                disabled={cannotPreview || !agent.enabled}
                onClick={() => run(false)}
              >
                <Play aria-hidden="true" />
                {t("run")}
              </Button>
              <Button
                variant="secondary"
                disabled={cannotPreview}
                onClick={() => run(true)}
              >
                <Eye aria-hidden="true" />
                {t("preview")}
              </Button>
            </div>
          </details>
          {!agent.subjects.length ? (
            <p className="text-sm text-amber-300">{t("noSubjects")}</p>
          ) : !agent.enabled && !stopped ? (
            <p className="text-sm text-neutral-400">{t("enableFirst")}</p>
          ) : null}
        </>
      ) : null}
      {agent.running ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 text-sm text-sky-300"
        >
          {t("runningNote")}
          <Button variant="secondary" loading={refreshing} onClick={onRefresh}>
            <RotateCw aria-hidden="true" />
            {t("refresh")}
          </Button>
        </div>
      ) : null}
      {hasPlan(agent.key) ? (
        canManage ? (
          <>
            <AgentPlan
              agentKey={agent.key}
              workspaceId={workspaceId}
              stopped={stopped}
              reportId={agent.runs.find(({ report }) => report)?.id}
            />
            {stopped || agent.key !== "lead" ? null : (
              <AgentChat workspaceId={workspaceId} busy={busy} act={act} />
            )}
          </>
        ) : null
      ) : (
        <AgentChanges
          changes={agent.changes}
          canManage={canManage}
          busy={busy}
          act={act}
        />
      )}
      <AgentReports runs={agent.runs} />
    </>
  );
  return (
    <li>
      <article aria-label={agent.name}>
        <h3>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-neutral-900"
          >
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 font-semibold text-neutral-100">
                {agent.name}
                <StateBadge state={state} />
              </span>
              <span className="line-clamp-2 break-words text-sm text-neutral-300">
                {last ?? t("noReports")}
              </span>
              <span className="text-xs text-neutral-400">
                {t("next")}:{" "}
                {agent.nextRunAt && !stopped
                  ? formatDateTime(agent.nextRunAt, locale)
                  : t("nextNone")}
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className={`mt-1 size-4 shrink-0 text-neutral-400 transition ${open ? "rotate-180" : ""}`}
            />
          </button>
        </h3>
        {open ? <div className="space-y-4 px-4 pb-4">{details()}</div> : null}
      </article>
    </li>
  );
}

const STATE_TONE = {
  on: "border-emerald-700 bg-emerald-900/40 text-emerald-300",
  running: "border-sky-700 bg-sky-900/40 text-sky-300",
  stopped: "border-amber-700 bg-amber-900/40 text-amber-300",
  error: "border-rose-700 bg-rose-900/40 text-rose-300",
  off: "border-neutral-700 bg-neutral-800 text-neutral-300",
};

export function StateBadge({ state }: { state: keyof typeof STATE_TONE }) {
  const { t } = useAgentsText();
  return (
    <span
      className={`rounded-full border px-2 py-0.5 text-xs font-medium ${STATE_TONE[state]}`}
    >
      {t(state)}
    </span>
  );
}
