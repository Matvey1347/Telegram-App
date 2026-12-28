"use client";

import { useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  DashboardComparison as Comparison,
  DashboardTheoryOutcome,
  DashboardTheoryTests,
} from "@telegram-system/shared";
import {
  completeDashboardTheory,
  getDashboardIntakeTest,
  getDashboardTheories,
  getDashboardTheoryEvidence,
  reopenDashboardTheory,
  setDashboardTheoryStart,
} from "@/lib/api";
import { dashboardKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";
import { formatDashboardDate, type DashboardPeriod } from "./dashboard-period";

/** Confirmed start of the current admission test, in UTC. */
const INTAKE_SINCE = "2026-12-26T16:29:00.000Z";

/** Admission test progress; one cache entry for both designs. */
export function useIntakeTest() {
  return useQuery({
    queryKey: dashboardKeys.intakeTest(INTAKE_SINCE),
    queryFn: () => getDashboardIntakeTest({ since: INTAKE_SINCE }),
    staleTime: 300_000,
  });
}

/** Local clock only, no requests: the page re-renders when the day changes, not every minute. */
function subscribeToMinutes(notify: () => void) {
  const timer = window.setInterval(notify, 60_000);
  return () => window.clearInterval(timer);
}

/** Theory tests, the evidence of the selected one and its actions; shared by both designs. */
export function useDashboardTheories({ evidence, period, latestWhenIdle = false }: {
  evidence?: Comparison["postcardTheory"];
  period: DashboardPeriod;
  /** Without a running test, select the one that ended last instead of nothing. */
  latestWhenIdle?: boolean;
}) {
  const client = useQueryClient();
  const workspaceContext = useAppShellWorkspace();
  const timezone = workspaceContext?.availableWorkspaces.find((item) => item.id === workspaceContext.workspaceId)?.timezone ?? "UTC";
  const readToday = () => formatDashboardDate(new Date(), timezone);
  const today = useSyncExternalStore(subscribeToMinutes, readToday, readToday);
  const [tab, setTab] = useState<"active" | "completed">("active");
  const [selectedId, setSelectedId] = useState("");
  // Undefined until the member picks a date: a page left open over midnight must not keep yesterday.
  const [pickedEnd, setEnd] = useState<string>();
  const end = pickedEnd ?? today;
  const query = useQuery({
    queryKey: dashboardKeys.theories(),
    queryFn: getDashboardTheories,
    staleTime: 300_000,
  });
  // Every running test, or a reopened one would be in neither list. The VP test stays the default.
  const vpFirst = (test: DashboardTheoryTests["tests"][number]) => Number(test.id !== query.data?.vpTestId);
  const current = query.data?.tests.filter((t) => !t.endedOn).sort((a, b) => vpFirst(a) - vpFirst(b)) ?? [];
  const completed = query.data?.tests.filter((t) => t.endedOn) ?? [];
  const rows = tab === "active" ? current : completed;
  const latest = latestWhenIdle && !current.length
    ? completed.reduce<(typeof completed)[number] | undefined>((last, test) => !last || test.endedOn! > last.endedOn! ? test : last, undefined)
    : undefined;
  const selected = rows.find((test) => test.id === selectedId) ?? rows[0] ?? latest;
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
    }) => completeDashboardTheory(id, { endedOn: pickedEnd ?? readToday(), outcome }),
    onMutate: () => ({ workspaceId: workspace() }),
    onSuccess: (test, _input, context) => {
      if (workspace() !== context.workspaceId) return;
      replaceTest(test);
      setSelectedId(test.id);
      setTab("completed");
    },
  });
  const reopen = useMutation({
    mutationFn: (id: string) => reopenDashboardTheory(id),
    onMutate: () => ({ workspaceId: workspace() }),
    onSuccess: (test, _input, context) => {
      if (workspace() !== context.workspaceId) return;
      replaceTest(test);
      setSelectedId(test.id);
      setTab("active");
    },
  });
  const busy = complete.isPending || save.isPending || reopen.isPending;
  return {
    query, today, tab, setTab, setSelectedId, end, setEnd, current, completed, rows, selected,
    isVp, needsSelection, selection, selectedEvidence, start, setDraft, save, complete, reopen, busy,
  };
}
