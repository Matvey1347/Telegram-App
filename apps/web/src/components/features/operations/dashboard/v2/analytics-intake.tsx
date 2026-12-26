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

/**
 * Test of admission, one block per channel: everyone accepted since the start,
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
  const since = `${data.since.slice(0, 16).replace("T", " ")} UTC`;
  return (
    <>
      <p className={styles.caption}>
        {ru ? `Отсчёт с ${since}` : `Counting from ${since}`}
      </p>
      {data.channels.map((channel: DashboardIntakeChannel) => (
        <section
          key={channel.id}
          className={styles.intakeChannel}
          aria-label={channelName(channel.title)}
        >
          <h4>
            <span className={styles.testAvatar}>
              <IconAvatar
                icon={channel.avatarPresentation}
                label={channel.title}
                decorative
              />
            </span>
            <span>{channelName(channel.title)}</span>
            <b>
              {!channel.dataComplete
                ? ru
                  ? "данные неполные"
                  : "incomplete data"
                : `${ru ? "принято" : "accepted"} ${num(channel.admitted)}`}
            </b>
          </h4>
          {channel.dataComplete && channel.day1 && (
            <table className={styles.intakeTable}>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">
                      {ru ? "Показатель" : "Metric"}
                    </span>
                  </th>
                  {WINDOWS.map(([key, hours]) => (
                    <th scope="col" key={key}>
                      {hours} {ru ? "ч" : "h"}
                      {channel[key]?.complete === false
                        ? ru
                          ? " (идёт)"
                          : " (running)"
                        : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, pick]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    {WINDOWS.map(([key]) => (
                      <td key={key}>
                        {num(channel[key] && pick(channel[key]))}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {channel.dataComplete && !channel.day1 && (
            <p className={styles.caption}>
              {ru ? "Принятых пока нет" : "No one accepted yet"}
            </p>
          )}
        </section>
      ))}
    </>
  );
}
