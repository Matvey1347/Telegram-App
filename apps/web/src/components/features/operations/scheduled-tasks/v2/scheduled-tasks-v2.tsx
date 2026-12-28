"use client";

import { useState } from "react";
import { Clock, RefreshCw } from "lucide-react";
import { CardMenuAction } from "@/components/ui/card-actions-menu";
import { Button, Card, Modal, PageHeader, Row, StatusPill } from "@/components/ui/v2/primitives";
import type { ScheduledTaskView } from "@/lib/api";
import { formatDateTime } from "@/lib/date-format";
import { useUiText } from "@/i18n/ui-text";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { formatSchedule, taskText } from "../scheduled-task-group";

const tones = { SUCCESS: "paid", FAILED: "error", SKIPPED: "waiting", RUNNING: "info" } as const;
const statuses = {
  SUCCESS: ["success", "успех"], FAILED: ["failed", "с ошибкой"],
  SKIPPED: ["skipped", "пропущена"], RUNNING: ["running", "идёт"],
} as const;

function useTaskText() {
  const i18n = useOptionalI18n();
  const ru = i18n?.locale === "ru";
  return { i18n, t: (en: string, local: string) => (ru ? local : en) };
}

/** The row says whether the task is on; `run` asks only how the last run ended. */
function TaskStatus({ task, run }: { task: ScheduledTaskView; run?: boolean }) {
  const { t } = useTaskText();
  if (!run && !task.enabled) return <StatusPill value={t("disabled", "выключена")} />;
  const status = task.lastRun?.status as keyof typeof statuses | undefined;
  return status ? <StatusPill value={t(statuses[status][0], statuses[status][1])} tone={tones[status]} /> : <StatusPill value={t("never run", "не запускалась")} />;
}

export function ScheduledTasksHeaderV2({ onRefresh }: { onRefresh: () => void }) {
  const { t } = useTaskText();
  return (
    <div className="mb-3">
      <PageHeader
        title={t("Scheduled Tasks", "Задачи по расписанию")}
        menu={{
          label: t("More", "Ещё"),
          children: <CardMenuAction className="min-h-11" label={t("Refresh", "Обновить")} icon={<RefreshCw size={16} />} onClick={onRefresh} />,
        }}
      />
    </div>
  );
}

/** As in the prototype: failed tasks first, then the rest; a row opens the task's window. */
export function ScheduledTasksV2({ tasks, runningTaskKey, onRun, onEdit, onHistory }: {
  tasks: ScheduledTaskView[];
  runningTaskKey?: string;
  onRun: (task: ScheduledTaskView) => void;
  onEdit: (task: ScheduledTaskView) => void;
  onHistory: (task: ScheduledTaskView) => void;
}) {
  const { i18n, t } = useTaskText();
  const tx = useUiText();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const open = tasks.find((task) => task.key === openKey);
  const failed = (task: ScheduledTaskView) => task.enabled && task.lastRun?.status === "FAILED";
  const sections = [
    [t("With errors", "С ошибками"), tasks.filter(failed)],
    [t("Workspace Operations", "Задачи пространства"), tasks.filter((task) => !failed(task) && task.scope === "WORKSPACE_OPERATION")],
    [t("System Maintenance", "Обслуживание системы"), tasks.filter((task) => !failed(task) && task.scope === "SYSTEM_MAINTENANCE")],
  ] as const;
  const then = (action: (task: ScheduledTaskView) => void) => () => {
    setOpenKey(null);
    action(open!);
  };
  return (
    <>
      {sections.map(([title, list]) => list.length > 0 && (
        <section key={title} className="mb-6 space-y-2">
          <h3 className="text-lg font-[640]">{title}</h3>
          <Card className="!py-1">
            {list.map((task) => (
              <button key={task.key} type="button" onClick={() => setOpenKey(task.key)}
                className="block w-full border-b border-neutral-800 text-left last:border-0">
                <Row
                  avatar={<span className="grid size-10 place-items-center rounded-xl bg-neutral-800"><Clock size={18} aria-hidden /></span>}
                  title={taskText(task, i18n, tx).name}
                  caption={
                    <>
                      {failed(task) && <span className="block text-rose-300">{task.lastRun?.error}</span>}
                      {formatSchedule(task.schedule, tx)}
                    </>
                  }
                  status={<TaskStatus task={task} />}
                />
              </button>
            ))}
          </Card>
        </section>
      ))}
      {open && (
        <Modal open onClose={() => setOpenKey(null)} title={taskText(open, i18n, tx).name} closeLabel={t("Close", "Закрыть")}>
          <p className="text-[13px] text-neutral-500">{taskText(open, i18n, tx).description}</p>
          <Row title={t("Schedule", "Сейчас")} amount={formatSchedule(open.schedule, tx)} status={<span className="text-[13px] text-neutral-500">{open.schedule.timezone}</span>} />
          <Row title={t("Next run", "Следующий запуск")} amount={open.nextRunAt ? formatDateTime(open.nextRunAt, i18n?.locale) : t("Disabled", "выключена")} />
          <Row
            title={t("Last run", "Последний раз")}
            caption={open.lastRun && (
              <>
                {open.lastRun.resultSummary}
                {open.lastRun.error && <span className="block text-rose-300">{open.lastRun.error}</span>}
              </>
            )}
            amount={open.lastRun ? formatDateTime(open.lastRun.startedAt, i18n?.locale) : "—"}
            status={open.lastRun && <TaskStatus task={open} run />}
          />
          <div className="mt-3 grid gap-2">
            {open.canRunNow && (
              <Button disabled={runningTaskKey === open.key} onClick={() => onRun(open)}>{t("Run now", "Запустить сейчас")}</Button>
            )}
            {open.canEdit && <Button variant="secondary" onClick={then(onEdit)}>{t("Edit settings", "Изменить настройки")}</Button>}
            <Button variant="secondary" onClick={then(onHistory)}>{t("History", "История")}</Button>
          </div>
        </Modal>
      )}
    </>
  );
}
