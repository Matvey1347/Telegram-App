"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { AppShell } from "@/components/layout/app-shell";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { Button, PageHeader } from "@/components/ui/primitives";
import { QueryContentState } from "@/components/ui/query-content-state";
import {
  scheduledTasksApi,
  type ScheduledTaskView,
  type UpdateScheduledTaskPayload,
} from "@/lib/api";
import { scheduledTaskKeys } from "@/lib/query-keys";
import { TaskGroup } from "./scheduled-task-group";
import { ScheduledTasksHeaderV2, ScheduledTasksV2 } from "./v2/scheduled-tasks-v2";
import { useUiText } from "@/i18n/ui-text";

const EditTaskModal = dynamic(
  () =>
    import("./scheduled-task-modals").then((module) => module.EditTaskModal),
  { loading: () => null },
);
const HistoryModal = dynamic(
  () =>
    import("./scheduled-task-modals").then((module) => module.HistoryModal),
  { loading: () => null },
);

export function ScheduledTasksPage() {
  const tx = useUiText();
  const v2 = useIsV2();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<ScheduledTaskView | null>(null);
  const [historyTask, setHistoryTask] = useState<ScheduledTaskView | null>(
    null,
  );
  const tasksQuery = useQuery({
    queryKey: scheduledTaskKeys.list(),
    queryFn: scheduledTasksApi.list,
  });
  const historyQuery = useQuery({
    queryKey: historyTask
      ? scheduledTaskKeys.runs(historyTask.key)
      : ["scheduled-tasks", "no-task", "runs"],
    queryFn: () => scheduledTasksApi.runs(historyTask?.key ?? "", 20),
    enabled: Boolean(historyTask),
  });
  const invalidateTask = async (taskKey: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: scheduledTaskKeys.root }),
      queryClient.invalidateQueries({
        queryKey: scheduledTaskKeys.runs(taskKey),
      }),
    ]);
  };
  const updateMutation = useMutation({
    mutationFn: (params: {
      taskKey: string;
      payload: UpdateScheduledTaskPayload;
    }) => scheduledTasksApi.update(params.taskKey, params.payload),
    onSuccess: (task) => {
      setEditing(null);
      void invalidateTask(task.key);
    },
  });
  const runMutation = useMutation({
    mutationFn: scheduledTasksApi.runNow,
    onSuccess: (run) => {
      void invalidateTask(run.taskKey);
    },
  });
  const tasks = tasksQuery.data?.items ?? [];
  const workspaceTasks = tasks.filter(
    (task) => task.scope === "WORKSPACE_OPERATION",
  );
  const systemTasks = tasks.filter(
    (task) => task.scope === "SYSTEM_MAINTENANCE",
  );

  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scheduledTaskKeys.root });

  return (
    <AppShell>
      {v2 ? <ScheduledTasksHeaderV2 onRefresh={refresh} /> : <PageHeader
        title={tx("Scheduled Tasks")}
        subtitle={tx("Workspace automations and protected platform maintenance jobs.")}
        action={
          <Button
            variant="secondary"
            onClick={refresh}
          >
            <span className="inline-flex items-center gap-2">
              <RefreshCw size={16} />
              {tx("Refresh")}
            </span>
          </Button>
        }
      />}
      <QueryContentState
        isLoading={tasksQuery.isLoading}
        isError={tasksQuery.isError}
        isEmpty={!tasks.length}
        loadingText={tx("Loading scheduled tasks")}
        errorText={tx("Failed to load scheduled tasks.")}
        emptyText={tx("No scheduled tasks are available for this workspace.")}
      >
        {v2 ? (
          <ScheduledTasksV2
            tasks={tasks}
            runningTaskKey={runMutation.isPending ? runMutation.variables : undefined}
            onRun={(task) => runMutation.mutate(task.key)}
            onEdit={setEditing}
            onHistory={setHistoryTask}
          />
        ) : <>
          {workspaceTasks.length ? (
            <TaskSection
              title={tx("Workspace Operations")}
              tasks={workspaceTasks}
              runningTaskKey={runMutation.variables}
              onRun={(task) => runMutation.mutate(task.key)}
              onEdit={setEditing}
              onHistory={setHistoryTask}
            />
          ) : null}
          {systemTasks.length ? (
            <TaskSection
              title={tx("System Maintenance")}
              tasks={systemTasks}
              runningTaskKey={runMutation.variables}
              onRun={(task) => runMutation.mutate(task.key)}
              onEdit={setEditing}
              onHistory={setHistoryTask}
            />
          ) : null}
        </>}
      </QueryContentState>
      {editing ? (
        <EditTaskModal
          task={editing}
          saving={updateMutation.isPending}
          onClose={() => setEditing(null)}
          onSave={(payload) =>
            updateMutation.mutate({ taskKey: editing.key, payload })
          }
        />
      ) : null}
      {historyTask ? (
        <HistoryModal
          task={historyTask}
          runs={historyQuery.data ?? []}
          loading={historyQuery.isLoading}
          onClose={() => setHistoryTask(null)}
        />
      ) : null}
    </AppShell>
  );
}

function TaskSection({
  title,
  tasks,
  runningTaskKey,
  onRun,
  onEdit,
  onHistory,
}: {
  title: string;
  tasks: ScheduledTaskView[];
  runningTaskKey?: string;
  onRun: (task: ScheduledTaskView) => void;
  onEdit: (task: ScheduledTaskView) => void;
  onHistory: (task: ScheduledTaskView) => void;
}) {
  const groups = new Map<string, ScheduledTaskView[]>();
  for (const task of tasks) {
    const key = task.group?.key ?? "OTHER";
    groups.set(key, [...(groups.get(key) ?? []), task]);
  }
  return (
    <section className="mb-6 space-y-3">
      <h3 className="text-lg font-semibold text-white">{title}</h3>
      {[...groups.entries()].map(([groupKey, groupTasks]) => (
        <TaskGroup
          key={groupKey}
          tasks={groupTasks}
          runningTaskKey={runningTaskKey}
          onRun={onRun}
          onEdit={onEdit}
          onHistory={onHistory}
        />
      ))}
    </section>
  );
}
