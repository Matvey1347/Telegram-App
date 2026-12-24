"use client";
import { useState } from "react";
import { Eye, Play, RotateCw } from "lucide-react";
import type { AgentsOverview, AgentView } from "@telegram-system/shared";
import { Button, ToggleRow } from "@/components/ui/primitives";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/date-format";
import { agentsApi } from "@/lib/features/operations/agents-api";
import { aiDisplayMoney } from "../ai-format";
import { AgentChanges } from "./agent-changes";
import { AgentChat } from "./agent-chat";
import { AgentReports } from "./agent-reports";
import { LeadPlan } from "./lead-plan";
import { useAgentsText } from "./use-agents-text";

export type AgentAct = (start: () => Promise<AgentsOverview>) => void;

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
  return (
    <article
      aria-label={agent.name}
      className="space-y-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4"
    >
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold text-neutral-100">
            {agent.name}
          </h3>
          <span
            className={`rounded-full border px-2 py-0.5 text-xs font-medium ${STATE_TONE[state]}`}
          >
            {t(state)}
          </span>
        </div>
        <p className="text-sm text-neutral-300">{agent.description}</p>
        <p className="text-xs text-neutral-400">
          {t("next")}:{" "}
          {agent.nextRunAt && !stopped
            ? formatDateTime(agent.nextRunAt, locale)
            : t("nextNone")}
          {" · "}
          {t("cost")}: {aiDisplayMoney(agent.monthCost)}
        </p>
      </header>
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
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
            {agent.subjects.length > 1 ? (
              <label className="block text-sm sm:w-72">
                <span className="mb-1 block text-neutral-300">
                  {t("scope")}
                </span>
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
              </label>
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
      {agent.key === "lead" ? (
        canManage ? (
          <>
            <LeadPlan
              workspaceId={workspaceId}
              stopped={stopped}
              reportId={agent.runs.find(({ report }) => report)?.id}
            />
            {stopped ? null : (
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
    </article>
  );
}

const STATE_TONE = {
  on: "border-emerald-700 bg-emerald-900/40 text-emerald-300",
  running: "border-sky-700 bg-sky-900/40 text-sky-300",
  stopped: "border-amber-700 bg-amber-900/40 text-amber-300",
  off: "border-neutral-700 bg-neutral-800 text-neutral-300",
};
