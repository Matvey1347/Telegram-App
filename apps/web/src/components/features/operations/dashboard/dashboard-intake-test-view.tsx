"use client";

import { useQuery } from "@tanstack/react-query";
import type {
  DashboardIntakeChannel,
  DashboardIntakeTest,
} from "@telegram-system/shared";
import { Star } from "lucide-react";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { getDashboardIntakeTest } from "@/lib/api";
import { dashboardKeys } from "@/lib/query-keys";
import { intakeLeaders, type IntakeWindowKey } from "./dashboard-intake-rank";

const WINDOWS: Array<{ key: IntakeWindowKey; ru: string; en: string }> = [
  {
    key: "day1",
    ru: "Первый день после",
    en: "First day after",
  },
  {
    key: "week",
    ru: "Первая неделя после",
    en: "First week after",
  },
];

function WindowTable({
  data,
  windowKey,
  ru,
}: {
  data: DashboardIntakeTest;
  windowKey: IntakeWindowKey;
  ru: boolean;
}) {
  const locale = ru ? "ru-RU" : "en-US";
  const num = (n: number | null | undefined) =>
    n == null ? "—" : new Intl.NumberFormat(locale).format(n);
  const lead = intakeLeaders(data.channels, windowKey);
  const label = WINDOWS.find((w) => w.key === windowKey)!;
  const cell = (
    c: DashboardIntakeChannel,
    metric: "views" | "reactions" | "left",
  ) => {
    const w = c[windowKey];
    const best = lead[metric] === c.id;
    return (
      <td
        key={metric}
        className={`px-2 py-2 text-right tabular-nums ${best ? "font-semibold text-emerald-300" : "text-neutral-200"}`}
      >
        {best && (
          <Star
            size={12}
            aria-label={ru ? "лучший" : "best"}
            className="mr-1 inline"
          />
        )}
        {num(w?.[metric])}
      </td>
    );
  };
  const headings = ru
    ? ["Канал", "Просмотры", "Реакции", "Отписки"]
    : ["Channel", "Views", "Reactions", "Unsubscribed"];
  return (
    <div className="space-y-1">
      <h4 className="text-sm font-medium text-neutral-300">
        {`${ru ? label.ru : label.en} ${data.sample} ${ru ? "заявок" : "requests"}`}
      </h4>
      <div className="overflow-auto rounded-lg border border-neutral-800">
        <table className="w-full min-w-[340px] text-sm">
          <thead className="bg-neutral-900 text-xs text-neutral-400">
            <tr>
              {headings.map((h, i) => (
                <th
                  scope="col"
                  key={h}
                  className={`px-2 py-2 font-medium ${i ? "text-right" : "text-left"}`}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800">
            {data.channels.map((c) => (
              <tr
                key={c.id}
                className={
                  lead.overall === c.id ? "bg-emerald-950/30" : undefined
                }
              >
                <th
                  scope="row"
                  className="px-2 py-2 text-left font-medium text-neutral-200"
                >
                  <span className="flex items-center gap-2">
                    <IconAvatar
                      icon={c.avatarPresentation}
                      label={c.title}
                      decorative
                      size="sm"
                    />
                    <span className="break-words">{c.title}</span>
                  </span>
                </th>
                {(["views", "reactions", "left"] as const).map((m) =>
                  cell(c, m),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Compare channels after each reaches the API sample. */
export function IntakeTest({ ru }: { ru: boolean }) {
  const query = useQuery({
    queryKey: dashboardKeys.intakeTest(),
    queryFn: getDashboardIntakeTest,
    staleTime: 300_000,
  });
  const data = query.data;
  return (
    <div className="space-y-3">
      <h3 className="font-medium text-neutral-200">
        {data ? (ru ? `Тест: впуск ${data.sample} заявок` : `Test: Admit ${data.sample} requests`) : (ru ? "Тест впуска заявок" : "Admission test")}
      </h3>
      {query.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : query.isError ? (
        <ErrorState
          text={
            ru
              ? "Не удалось загрузить тест впуска"
              : "Could not load the intake test"
          }
          onRetry={() => void query.refetch()}
        />
      ) : data ? (
        <>
          <ul className="grid gap-2 sm:grid-cols-3">
            {data.channels.map((c) => (
              <li
                key={c.id}
                className="flex items-center gap-2 rounded-lg border border-neutral-800 p-2 text-sm"
              >
                <IconAvatar
                  icon={c.avatarPresentation}
                  label={c.title}
                  decorative
                  size="sm"
                />
                <span className="min-w-0">
                  <span className="block break-words font-medium text-neutral-200">
                    {c.title}
                  </span>
                  <span className="block text-xs text-neutral-400">
                    {`${ru ? "Впущено" : "Admitted"}: ${c.admitted} / ${data.sample}`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {data.channels.length > 0 &&
            data.channels.every((c) => c.reachedAt) &&
            WINDOWS.map(({ key }) => (
              <WindowTable key={key} data={data} windowKey={key} ru={ru} />
            ))}
        </>
      ) : null}
    </div>
  );
}
