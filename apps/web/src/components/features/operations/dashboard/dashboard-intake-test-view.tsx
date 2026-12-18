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
    ru: "Первый день после 500 заявок",
    en: "First day after 500 requests",
  },
  {
    key: "week",
    ru: "Первая неделя после 500 заявок",
    en: "First week after 500 requests",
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
  const title = data.channels.find((c) => c.id === lead.overall)?.title;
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
        {ru ? label.ru : label.en}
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
      <p role="status" className="text-sm text-neutral-300">
        {title
          ? `${ru ? "Лучше всего отреагировал" : "Best response"}: ${title}${lead.provisional ? (ru ? " (период ещё идёт)" : " (period still running)") : ""}`
          : data.channels.some((c) => c[windowKey])
            ? ru
              ? "Пока нет явного лидера."
              : "No clear leader yet."
            : ru
              ? "Данных за период ещё нет: ждём 500 заявок в каждом канале."
              : "No data for this period yet: waiting for 500 requests in each channel."}
      </p>
    </div>
  );
}

/** Test 2: three channels, 500 admitted requests each; start is automatic. */
export function IntakeTest({ ru }: { ru: boolean }) {
  const query = useQuery({
    queryKey: dashboardKeys.intakeTest(),
    queryFn: getDashboardIntakeTest,
    staleTime: 300_000,
  });
  const data = query.data;
  const date = (iso: string) =>
    new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  return (
    <div className="space-y-3">
      <h3 className="font-medium text-neutral-200">
        {ru
          ? "Тест 2: впуск по 500 заявок в каждый из трёх каналов"
          : "Test 2: 500 admitted requests into each of three channels"}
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
                    {c.reachedAt
                      ? `${ru ? "500 набрано" : "500 reached"}: ${date(c.reachedAt)}`
                      : `${ru ? "Впущено" : "Admitted"}: ${c.admitted} / ${data.sample}`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {data.missing.length > 0 && (
            <p role="alert" className="text-sm text-amber-300">
              {ru ? "Канал не найден" : "Channel not found"}:{" "}
              {data.missing.join(", ")}
            </p>
          )}
          <p className="text-sm text-neutral-300">
            {data.startedAt
              ? `${ru ? "Старт теста (автоматически)" : "Test started (automatic)"}: ${date(data.startedAt)}`
              : ru
                ? "Тест стартует автоматически, когда в каждый канал будет впущено 500 заявок."
                : "The test starts automatically once 500 requests are admitted into every channel."}
          </p>
          {WINDOWS.map(({ key }) => (
            <WindowTable key={key} data={data} windowKey={key} ru={ru} />
          ))}
          <p className="text-xs text-neutral-500">
            {ru
              ? "Окно считается от момента, когда в канал впущена 500-я заявка. Просмотры и реакции: свои посты канала за окно. Отписки: сколько из первых 500 впущенных ушло за окно. Лучший: больше просмотров и реакций, меньше отписок; общий лидер по числу побед."
              : "The window starts when the channel's 500th request is admitted. Views and reactions: the channel's own posts in the window. Unsubscribed: how many of the first 500 admitted left in the window. Best: more views and reactions, fewer unsubscribes; overall leader by wins."}
          </p>
        </>
      ) : null}
    </div>
  );
}
