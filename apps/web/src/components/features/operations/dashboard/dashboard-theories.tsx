"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  DashboardComparison as Comparison,
  DashboardTheoryOutcome,
  DashboardTheoryTests,
} from "@telegram-system/shared";
import {
  FlaskConical,
  CheckCircle2,
  CircleDashed,
  XCircle,
} from "lucide-react";
import {
  Button,
  Card,
  DateInput,
  ErrorState,
  FormField,
  Select,
  Skeleton,
} from "@/components/ui/primitives";
import {
  completeDashboardTheory,
  setDashboardTheoryStart,
  getDashboardTheoryEvidence,
  getDashboardTheories,
} from "@/lib/api";
import { dashboardKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { formatDashboardDate, type DashboardPeriod } from "./dashboard-period";

import { NetworkPicture } from "./dashboard-theory-network-view";
import { IntakeTest } from "./dashboard-intake-test-view";
import { TheoryPeriodReport } from "./dashboard-theory-period-report";

export function DashboardTheories({
  evidence,
  period,
  photos = {},
}: {
  evidence?: Comparison["postcardTheory"];
  period: DashboardPeriod;
  photos?: Record<string, string | null>;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const client = useQueryClient();
  const workspaceContext = useAppShellWorkspace();
  const timezone = workspaceContext?.availableWorkspaces.find((item) => item.id === workspaceContext.workspaceId)?.timezone ?? "UTC";
  const today = formatDashboardDate(new Date(), timezone);
  const [tab, setTab] = useState<"active" | "completed">("active");
  const [selectedId, setSelectedId] = useState("");
  const [end, setEnd] = useState(today);
  const query = useQuery({
    queryKey: dashboardKeys.theories(),
    queryFn: getDashboardTheories,
    staleTime: 300_000,
  });
  const current = query.data?.tests.filter(
    (t) => !t.endedOn && (!query.data.vpTestId || t.id === query.data.vpTestId),
  ) ?? [];
  const completed = query.data?.tests.filter((t) => t.endedOn) ?? [];
  const rows = tab === "active" ? current : completed;
  const selected = rows.find((test) => test.id === selectedId) ?? rows[0];
  const dateFrom = selected?.startedOn ?? period.dateFrom;
  const dateTo = selected?.endedOn ?? (selected ? today : period.dateTo);
  const different = dateFrom !== period.dateFrom || dateTo !== period.dateTo;
  const isVp = Boolean(selected && selected.id === query.data?.vpTestId);
  const needsSelection = Boolean(selected && (isVp || different));
  const selection = useQuery({
    queryKey: dashboardKeys.theoryEvidence(dateFrom, dateTo, workspaceContext?.workspaceId, timezone),
    queryFn: () => getDashboardTheoryEvidence(isVp && !selected?.endedOn ? { dateFrom } : { dateFrom, dateTo }),
    enabled: Boolean(needsSelection && (!selected?.endedOn || dateFrom <= dateTo)),
    placeholderData: () => undefined,
    staleTime: isVp ? 86_400_000 : 900_000,
    gcTime: isVp ? 86_400_000 : 300_000,
  });
  const selectedEvidence = needsSelection ? selection.data : evidence?.selected;
  const workspace = () => localStorage.getItem("selected-workspace-id");
  const [draft, setDraft] = useState<{ id: string; date: string }>();
  const start = draft && draft.id === selected?.id ? draft.date : selected?.startedOn;
  function replaceTest(test: DashboardTheoryTests["tests"][number]) {
    client.setQueryData<DashboardTheoryTests>(dashboardKeys.theories(), (old) =>
      old && { ...old, tests: old.tests.map((row) => row.id === test.id ? test : row) },
    );
  }
  const save = useMutation({
    mutationFn: ({ id, date }: { id: string; date: string }) =>
      setDashboardTheoryStart(id, date),
    onMutate: () => ({ workspaceId: workspace() }),
    onSuccess: (test, _input, context) => {
      if (workspace() !== context.workspaceId) return;
      replaceTest(test);
      setDraft(undefined);
    },
  });
  const complete = useMutation({
    mutationFn: ({
      id,
      outcome,
    }: {
      id: string;
      outcome: DashboardTheoryOutcome;
    }) => completeDashboardTheory(id, { endedOn: end, outcome }),
    onMutate: () => ({ workspaceId: workspace() }),
    onSuccess: (test, _input, context) => {
      if (workspace() !== context.workspaceId) return;
      replaceTest(test);
      setSelectedId(test.id);
      setTab("completed");
    },
  });
  const busy = complete.isPending || save.isPending;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <FlaskConical size={19} className="text-violet-300" />
            {ru ? "Тесты теорий" : "Theory experiments"}
          </h2>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant={tab === "active" ? "primary" : "secondary"}
          onClick={() => setTab("active")}
        >
          {ru ? "Тест: текущий" : "Current test"} {current.length}
        </Button>
        <Button
          variant={tab === "completed" ? "primary" : "secondary"}
          onClick={() => setTab("completed")}
        >
          {ru ? "Завершённые" : "Completed"} (
          {completed.length})
        </Button>
      </div>
      {query.isLoading && <Skeleton className="h-12 w-full" />}
      {query.isError && (
        <ErrorState
          text={
            ru ? "Не удалось загрузить тесты" : "Could not load experiments"
          }
          onRetry={() => void query.refetch()}
        />
      )}
      {rows.length > 1 && (
        <FormField label={ru ? "Тест" : "Experiment"}>
          <Select
            value={selected?.id}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {rows.map((test) => (
              <option key={test.id} value={test.id}>
                {test.title} · {test.startedOn}
              </option>
            ))}
          </Select>
        </FormField>
      )}
      {tab === "active" && <IntakeTest ru={ru} />}
      {selected ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h3 className="font-medium text-neutral-100">
              {tab === "active" ? (ru ? "ВП только в Листівках" : "Cross-promotion only in Listivky") : selected.title}
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
              {selected.outcome === "SUCCESS" ? (
                <span className="flex items-center gap-1 text-emerald-300">
                  <CheckCircle2 size={15} />
                  {ru ? "Успешно" : "Successful"}
                </span>
              ) : selected.outcome === "FAILURE" ? (
                <span className="flex items-center gap-1 text-rose-300">
                  <XCircle size={15} />
                  {ru ? "Неуспешно" : "Unsuccessful"}
                </span>
              ) : (
                <span className="flex items-center gap-1 text-blue-300">
                  <CircleDashed size={15} />
                  {ru ? "В процессе" : "In progress"}
                </span>
              )}
              <span>
                {selected.startedOn} — {selected.endedOn ?? today}
              </span>
            </div>
          </div>
          {!selected.endedOn && query.data?.canManage && (
            <div className="flex min-w-0 flex-wrap items-end gap-2">
              <FormField label={ru ? "Дата старта" : "Start date"}>
                <DateInput
                  key={selected.id}
                  aria-label={ru ? "Дата старта" : "Start date"}
                  value={start}
                  max={today}
                  onChange={(e) => setDraft({id: selected.id, date: e.target.value})}
                />
              </FormField>
              <Button
                disabled={busy || !start || start > today || start === selected.startedOn}
                onClick={() => start && save.mutate({id: selected.id, date: start})}
              >
                {ru ? "Сохранить начало" : "Save start"}
              </Button>
              <FormField label={ru ? "Завершение" : "End date"}>
                <DateInput
                  value={end}
                  min={selected.startedOn}
                  max={today}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </FormField>
              <Button
                variant="secondary"
                disabled={
                  busy || start !== selected.startedOn || !end || end < selected.startedOn || end > today
                }
                onClick={() =>
                  complete.mutate({ id: selected.id, outcome: "SUCCESS" })
                }
              >
                {ru ? "Успешно" : "Successful"}
              </Button>
              <Button
                variant="secondary"
                disabled={
                  busy || start !== selected.startedOn || !end || end < selected.startedOn || end > today
                }
                onClick={() =>
                  complete.mutate({ id: selected.id, outcome: "FAILURE" })
                }
              >
                {ru ? "Неуспешно" : "Unsuccessful"}
              </Button>
            </div>
          )}
        </div>
      ) : null}
      {selected && isVp && !selection.isFetching && !selection.isError && (
        <TheoryPeriodReport from={selected.startedOn} endedOn={selected.endedOn} report={selectedEvidence?.periodReport} ru={Boolean(ru)} />
      )}
      {(save.isError || complete.isError) && (
        <p role="alert" className="text-sm text-rose-300">
          {ru ? "Не удалось сохранить тест." : "Could not save the experiment."}
        </p>
      )}
      {selected && (
        <>
          {selection.isFetching && needsSelection ? (
            <Skeleton className="h-32 w-full" />
          ) : selection.isError && needsSelection ? (
            <ErrorState
              text={
                ru
                  ? "Не удалось загрузить метрики теста"
                  : "Could not load experiment metrics"
              }
              onRetry={() => void selection.refetch()}
            />
          ) : (
            selectedEvidence && (
              <>
                <NetworkPicture
                  period={selectedEvidence}
                  photos={photos}
                  ru={Boolean(ru)}
                />
              </>
            )
          )}
        </>
      )}
    </Card>
  );
}
