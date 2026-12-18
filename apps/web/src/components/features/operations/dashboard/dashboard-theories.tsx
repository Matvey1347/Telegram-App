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
  Input,
  Select,
  Skeleton,
} from "@/components/ui/primitives";
import {
  completeDashboardTheory,
  createDashboardTheory,
  getDashboardTheoryEvidence,
  getDashboardTheories,
} from "@/lib/api";
import { dashboardKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { formatDashboardDate, type DashboardPeriod } from "./dashboard-period";

import { EvidenceTable } from "./dashboard-theory-evidence";
import { FunnelTable } from "./dashboard-theory-funnel";
import { ChannelComparison } from "./dashboard-theory-compare-view";
import { IntakeTest } from "./dashboard-intake-test-view";

const THEME_RU = "ВП только на каналах с листовками";
const THEME_EN = "Cross-promotion only on postcard channels";

export function DashboardTheories({
  evidence,
  period,
}: {
  evidence?: Comparison["postcardTheory"];
  period: DashboardPeriod;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const client = useQueryClient();
  const today = formatDashboardDate(new Date());
  const [tab, setTab] = useState<"active" | "completed">("active");
  const [selectedId, setSelectedId] = useState("");
  const [title, setTitle] = useState("");
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [createOpen, setCreateOpen] = useState(false);
  const query = useQuery({
    queryKey: dashboardKeys.theories(),
    queryFn: getDashboardTheories,
    staleTime: 300_000,
  });
  const rows =
    query.data?.tests.filter(
      (test) => Boolean(test.endedOn) === (tab === "completed"),
    ) ?? [];
  const selected = rows.find((test) => test.id === selectedId) ?? rows[0];
  const dateFrom = selected?.startedOn ?? period.dateFrom;
  const dateTo = selected?.endedOn ?? (selected ? today : period.dateTo);
  const different = dateFrom !== period.dateFrom || dateTo !== period.dateTo;
  const selection = useQuery({
    queryKey: dashboardKeys.theoryEvidence(dateFrom, dateTo),
    queryFn: () => getDashboardTheoryEvidence({ dateFrom, dateTo }),
    enabled: Boolean(selected && different && dateFrom <= dateTo),
    placeholderData: () => undefined,
    staleTime: 900_000,
  });
  const selectedEvidence =
    selected && different ? selection.data : evidence?.selected;
  const workspace = () => localStorage.getItem("selected-workspace-id");
  const create = useMutation({
    mutationFn: createDashboardTheory,
    onMutate: () => ({ workspaceId: workspace() }),
    onSuccess: (test, _input, context) => {
      if (workspace() !== context.workspaceId) return;
      client.setQueryData<DashboardTheoryTests>(
        dashboardKeys.theories(),
        (old) => (old ? { ...old, tests: [test, ...old.tests] } : old),
      );
      setTab("active");
      setSelectedId(test.id);
      setCreateOpen(false);
      setTitle("");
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
      client.setQueryData<DashboardTheoryTests>(
        dashboardKeys.theories(),
        (old) =>
          old
            ? {
                ...old,
                tests: old.tests.map((row) =>
                  row.id === test.id ? test : row,
                ),
              }
            : old,
      );
      setSelectedId(test.id);
      setTab("completed");
    },
  });
  const busy = create.isPending || complete.isPending;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <FlaskConical size={19} className="text-violet-300" />
            {ru ? "Тесты теорий" : "Theory experiments"}
          </h2>
          <p className="mt-1 text-sm text-neutral-400">
            {ru
              ? "ВП только на листовках: сравните рост аудитории, вступления и отписки по источникам."
              : "Postcard-only cross-promotion: compare audience change, joins and departures by source."}
          </p>
        </div>
        {query.data?.canManage && (
          <Button
            variant="secondary"
            onClick={() => setCreateOpen((open) => !open)}
          >
            {ru ? "Начать тест" : "Start experiment"}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant={tab === "active" ? "primary" : "secondary"}
          onClick={() => setTab("active")}
        >
          {ru ? "Текущие" : "Current"} (
          {query.data?.tests.filter((t) => !t.endedOn).length ?? 0})
        </Button>
        <Button
          variant={tab === "completed" ? "primary" : "secondary"}
          onClick={() => setTab("completed")}
        >
          {ru ? "Завершённые" : "Completed"} (
          {query.data?.tests.filter((t) => t.endedOn).length ?? 0})
        </Button>
      </div>
      {createOpen && query.data?.canManage && (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-neutral-800 p-3">
          <FormField
            label={
              ru
                ? "Название теста ВП на листовках"
                : "Postcard VP experiment title"
            }
          >
            <Input
              value={title}
              placeholder={ru ? THEME_RU : THEME_EN}
              maxLength={160}
              onChange={(e) => setTitle(e.target.value)}
            />
          </FormField>
          <FormField label={ru ? "Дата старта" : "Start date"}>
            <DateInput
              value={start}
              max={today}
              onChange={(e) => setStart(e.target.value)}
            />
          </FormField>
          <Button
            disabled={busy || !start || start > today}
            onClick={() =>
              create.mutate({
                title: title.trim() || (ru ? THEME_RU : THEME_EN),
                startedOn: start,
              })
            }
          >
            {ru ? "Запустить" : "Start"}
          </Button>
        </div>
      )}
      {query.isLoading && <Skeleton className="h-12 w-full" />}
      {query.isError && (
        <ErrorState
          text={
            ru ? "Не удалось загрузить тесты" : "Could not load experiments"
          }
          onRetry={() => void query.refetch()}
        />
      )}
      {rows.length > 0 && (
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
      {selected ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h3 className="font-medium text-neutral-100">{selected.title}</h3>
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
            <div className="flex flex-wrap items-end gap-2">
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
                  busy || !end || end < selected.startedOn || end > today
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
                  busy || !end || end < selected.startedOn || end > today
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
      ) : (
        query.data && (
          <p className="text-sm text-neutral-400">
            {tab === "active"
              ? ru
                ? "Нет активного теста. Ниже исходные наблюдения для первой теории."
                : "No active experiment. Baseline observations for the first theory appear below."
              : ru
                ? "Нет завершённых тестов."
                : "No completed experiments."}
          </p>
        )
      )}
      {(create.isError || complete.isError) && (
        <p role="alert" className="text-sm text-rose-300">
          {ru ? "Не удалось сохранить тест." : "Could not save the experiment."}
        </p>
      )}
      {(tab === "active" || selected) && (
        <>
          <IntakeTest ru={Boolean(ru)} />
          <h3 className="font-medium text-neutral-200">
            {ru
              ? "Результат ВП на листовках за период теста"
              : "Postcard VP experiment period results"}
          </h3>
          {selection.isFetching && selected && different ? (
            <Skeleton className="h-32 w-full" />
          ) : selection.isError && selected && different ? (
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
                <EvidenceTable periods={[selectedEvidence]} ru={Boolean(ru)} />
                <FunnelTable period={selectedEvidence} ru={Boolean(ru)} />
                <ChannelComparison period={selectedEvidence} ru={Boolean(ru)} />
              </>
            )
          )}
          <h3 className="font-medium text-neutral-200">
            {ru ? "История по месяцам" : "Monthly history"}
          </h3>
          {evidence?.months && (
            <EvidenceTable periods={evidence.months} ru={Boolean(ru)} />
          )}
        </>
      )}
    </Card>
  );
}
