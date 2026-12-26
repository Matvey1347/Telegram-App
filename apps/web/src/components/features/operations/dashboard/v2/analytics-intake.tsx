"use client";

import type {
  DashboardIntakeChannel,
  DashboardIntakeTest,
  DashboardIntakeWindow,
} from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { channelName } from "@/lib/channel-name";
import styles from "./analytics-v2.module.css";

const WINDOWS = [
  ["day1", 24],
  ["day2", 48],
  ["day3", 72],
] as const;

/** The widest window there is. The test counts seven days from the first admission: a finished week no longer grows. */
const latest = (channel: DashboardIntakeChannel) =>
  channel.week ?? channel.day3 ?? channel.day2 ?? channel.day1;

/**
 * Test of admission, one folded row per channel: how many stayed of the accepted
 * and the views so far. Opened, it shows everyone accepted since the start,
 * how many left and stayed, by 24/48/72 hours (accepted = left + remaining). Views and reactions are all posts of the channel
 * in the window (no attribution to the admitted). An unfinished journal read is
 * said so instead of a number.
 */
export function IntakeChannels({
  data,
  ru,
}: {
  data: DashboardIntakeTest;
  ru: boolean;
}) {
  const num = (value: number | null | undefined) =>
    value == null
      ? "—"
      : new Intl.NumberFormat(ru ? "ru-RU" : "en-US").format(value);
  const rows: Array<[string, (w: DashboardIntakeWindow) => number | null]> = [
    [ru ? "Принято" : "Accepted", (w) => w.accepted],
    [ru ? "Отписки когорты" : "Cohort left", (w) => w.left],
    [ru ? "Отписки по учтённым входам" : "Left from tracked joins", (w) => w.totalLeft],
    [ru ? "Осталось" : "Remaining", (w) => w.remaining],
    [ru ? "Просмотры" : "Views", (w) => w.views],
    [ru ? "Реакции" : "Reactions", (w) => w.reactions],
  ];
  const since = new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(new Date(data.since));
  const head = (channel: DashboardIntakeChannel, result: string) => (
    <span className={styles.intakeHead}>
      <span className={styles.testAvatar}>
        <IconAvatar icon={channel.avatarPresentation} label={channel.title} decorative />
      </span>
      <span>{channelName(channel.title)}</span>
      <b>{result}</b>
    </span>
  );
  return (
    <>
      <p className={styles.caption}>
        {ru ? `Отсчёт с ${since}` : `Counting from ${since}`}
      </p>
      {data.channels.map((channel) => {
        const now = latest(channel);
        if (!channel.dataComplete || !now)
          return (
            <div key={channel.id} className={styles.intakeChannel}>
              {head(channel, !channel.dataComplete
                ? ru ? "данные неполные" : "incomplete data"
                : ru ? "принятых пока нет" : "no one accepted yet")}
            </div>
          );
        return (
          <details key={channel.id} className={styles.intakeChannel}>
            <summary>
              {head(channel, ru
                ? `осталось ${num(now.remaining)} из ${num(now.accepted)}`
                : `${num(now.remaining)} of ${num(now.accepted)} stayed`)}
              <small>
                {ru
                  ? `вышло ${num(now.left)} · просмотры ${num(now.views)}`
                  : `left ${num(now.left)} · views ${num(now.views)}`}
                {channel.week?.complete && (ru ? " · итог за 7 дней" : " · result of 7 days")}
              </small>
            </summary>
            <table className={styles.intakeTable}>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">{ru ? "Показатель" : "Metric"}</span>
                  </th>
                  {WINDOWS.map(([key, hours]) => (
                    <th scope="col" key={key}>
                      {hours} {ru ? "ч" : "h"}
                      {channel[key]?.complete === false ? (ru ? " (идёт)" : " (running)") : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, pick]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    {WINDOWS.map(([key]) => (
                      <td key={key}>{num(channel[key] && pick(channel[key]))}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        );
      })}
    </>
  );
}
