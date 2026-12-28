"use client";

import type { DashboardComparison as Comparison } from "@telegram-system/shared";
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
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { DashboardPeriod } from "./dashboard-period";

import { NetworkPicture } from "./dashboard-theory-network-view";
import { TestFold } from "./dashboard-test-fold";
import { IntakeTest } from "./dashboard-intake-test-view";
import { TheoryPeriodReport } from "./dashboard-theory-period-report";
import { useDashboardTheories } from "./use-dashboard-theories";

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
  const {
    query, today, tab, setTab, setSelectedId, end, setEnd, current, completed, rows, selected,
    isVp, needsSelection, selection, selectedEvidence, start, setDraft, save, complete, busy,
  } = useDashboardTheories({ evidence, period });
  const manageable = Boolean(selected && !selected.endedOn && query.data?.canManage);
  const picture = needsSelection && (selection.isFetching || selection.isError) ? undefined : selectedEvidence;
  const foldTitle = manageable
    ? ru ? "Даты, итог и каналы" : "Dates, result and channels"
    : ru ? "Каналы" : "Channels";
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
        <div className="space-y-1">
          <h3 className="font-medium text-neutral-100">
            {tab === "active" && (isVp || !query.data?.vpTestId) ? (ru ? "ВП только в Листівках" : "Cross-promotion only in Listivky") : selected.title}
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
      ) : null}
      {selected && isVp && !selection.isFetching && !selection.isError && (
        <TheoryPeriodReport from={selected.startedOn} endedOn={selected.endedOn} report={selectedEvidence?.periodReport} ru={Boolean(ru)} />
      )}
      {(save.isError || complete.isError) && (
        <p role="alert" className="text-sm text-rose-300">
          {ru ? "Не удалось сохранить тест." : "Could not save the experiment."}
        </p>
      )}
      {selected && needsSelection && selection.isFetching && <Skeleton className="h-32 w-full" />}
      {selected && needsSelection && !selection.isFetching && selection.isError && (
        <ErrorState
          text={
            ru
              ? "Не удалось загрузить метрики теста"
              : "Could not load experiment metrics"
          }
          onRetry={() => void selection.refetch()}
        />
      )}
      {selected && (picture || manageable) && (
        <TestFold key={selected.id} title={foldTitle}>
          {manageable && (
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
          {picture && (
            <NetworkPicture period={picture} photos={photos} ru={Boolean(ru)} />
          )}
        </TestFold>
      )}
    </Card>
  );
}
