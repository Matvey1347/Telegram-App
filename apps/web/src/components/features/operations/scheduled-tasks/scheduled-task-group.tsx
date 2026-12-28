"use client";

import type { ReactNode } from "react";
import { History, Pencil, Play } from "lucide-react";
import { Table } from "@/components/ui/primitives";
import { formatDateTime as formatDisplayDateTime } from "@/lib/date-format";
import type { ScheduledTaskSchedule, ScheduledTaskView } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useUiText, type UiText } from "@/i18n/ui-text";

export function taskText(task: ScheduledTaskView, i18n: ReturnType<typeof useOptionalI18n>, tx: UiText) {
  return task.key === "telegram.invite_links.sync" && i18n
    ? { name: i18n.t("scheduledTasks.inviteName"), description: i18n.t("scheduledTasks.inviteDescription") }
    : { name: tx(task.name), description: tx(task.description) };
}

export function TaskGroup({
  tasks,
  runningTaskKey,
  onRun,
  onEdit,
  onHistory,
}: {
  tasks: ScheduledTaskView[];
  runningTaskKey?: string;
  onRun: (task: ScheduledTaskView) => void;
  onEdit: (task: ScheduledTaskView) => void;
  onHistory: (task: ScheduledTaskView) => void;
}) {
  const tx = useUiText();
  const group = tasks[0]?.group;
  const i18n = useOptionalI18n();
  return (
    <div className="overflow-hidden rounded-lg border border-neutral-800 bg-neutral-900/70">
      {group ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-800 bg-neutral-950/70 px-3 py-3">
          <div>
            <h4 className="font-medium text-white">{tx(group.name)}</h4>
            <p className="mt-1 text-xs text-neutral-400">{tx(group.description)}</p>
          </div>
        </div>
      ) : null}
        <Table>
          <thead className="border-b border-neutral-800 bg-neutral-950 text-xs uppercase text-neutral-500">
            <tr>
              <th className="px-3 py-2">{tx("Task")}</th>
              <th className="px-3 py-2">{tx("Schedule")}</th>
              <th className="px-3 py-2">{tx("Next")}</th>
              <th className="px-3 py-2">{tx("Last")}</th>
              <th className="px-3 py-2 text-right">{tx("Actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800">
            {tasks.map((task) => (
              <tr key={task.key} className="align-top">
                <td className="max-w-sm px-3 py-3">
                  <div className="flex items-start gap-2">
                    <StatusDot
                      enabled={task.enabled}
                      status={task.lastRun?.status}
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-white">{taskText(task, i18n, tx).name}</p>
                      <p className="mt-1 text-xs text-neutral-400">
                        {taskText(task, i18n, tx).description}
                      </p>
                      {task.lastRun?.error ? (
                        <p className="mt-2 rounded border border-rose-900 bg-rose-950/30 px-2 py-1 text-xs text-rose-200">
                          {task.lastRun.error}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </td>
                <td className="px-3 py-3 text-sm text-neutral-300">
                  {formatSchedule(task.schedule, tx)}
                  <p className="text-xs text-neutral-500">
                    {task.schedule.timezone}
                  </p>
                </td>
                <td className="px-3 py-3 text-sm text-neutral-300">
                  {task.nextRunAt ? formatDateTime(task.nextRunAt) : tx("Disabled")}
                </td>
                <td className="px-3 py-3 text-sm text-neutral-300">
                  {task.lastRun ? (
                    <>
                      <Badge tone={task.lastRun.status}>
                        {tx(task.lastRun.status)}
                      </Badge>
                      <p className="mt-1 text-xs text-neutral-500">
                        {formatDateTime(task.lastRun.startedAt)}
                        {task.lastRun.durationMs != null
                          ? ` · ${tx("{count} ms", { count: task.lastRun.durationMs })}`
                          : ""}
                      </p>
                      {task.lastRun.resultSummary ? (
                        <p className="mt-1 text-xs text-neutral-400">{task.lastRun.resultSummary}</p>
                      ) : null}
                    </>
                  ) : (
                    tx("Never")
                  )}
                </td>
                <td className="px-3 py-3">
                  <div className="flex justify-end gap-2">
                    <IconAction label={tx("History")} onClick={() => onHistory(task)}>
                      <History size={15} />
                    </IconAction>
                    {task.canEdit ? (
                      <IconAction label={tx("Edit")} onClick={() => onEdit(task)}>
                        <Pencil size={15} />
                      </IconAction>
                    ) : null}
                    {task.canRunNow ? (
                      <IconAction
                        label={tx("Run now")}
                        disabled={runningTaskKey === task.key}
                        onClick={() => onRun(task)}
                      >
                        <Play size={15} />
                      </IconAction>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
    </div>
  );
}

function IconAction({
  label,
  children,
  disabled,
  onClick,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-700 text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function StatusDot({
  enabled,
  status,
}: {
  enabled: boolean;
  status?: string | null;
}) {
  const color = !enabled
    ? "bg-neutral-600"
    : status === "FAILED"
      ? "bg-rose-400"
      : "bg-emerald-400";
  return <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${color}`} />;
}

function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  const cls =
    tone === "FAILED"
      ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
      : tone === "SUCCESS"
        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
        : tone === "SKIPPED"
          ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
          : "border-sky-500/30 bg-sky-500/10 text-sky-200";
  return (
    <span className={`inline-flex rounded border px-2 py-0.5 text-xs ${cls}`}>
      {children}
    </span>
  );
}

export function formatSchedule(schedule: ScheduledTaskSchedule, tx: UiText) {
  if (schedule.frequency === "DAILY") return tx("Daily at {time}", { time: schedule.time });
  return tx("Every {minutes} min", { minutes: schedule.intervalMinutes });
}

function formatDateTime(value: string) {
  return formatDisplayDateTime(value);
}
