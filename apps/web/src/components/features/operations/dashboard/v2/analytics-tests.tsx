"use client";

import { useState } from "react";
import type { DashboardComparison, DashboardTheoryOutcome } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { DashboardPeriod } from "../dashboard-period";
import { useTheoryReportItems } from "../dashboard-theory-period-report";
import { useDashboardTheories, useIntakeTest } from "../use-dashboard-theories";
import styles from "./analytics-v2.module.css";

/** Running tests. Dates, results by network and finished tests are in the detailed view. */
export function AnalyticsTests({ evidence, period, onDetails }: {
  evidence?: DashboardComparison["postcardTheory"];
  period: DashboardPeriod;
  onDetails: () => void;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  return (
    <section className={styles.block}>
      <h2>{ru ? "Тесты" : "Tests"}</h2>
      <IntakeCard ru={ru} onDetails={onDetails} />
      <TheoryCard ru={ru} evidence={evidence} period={period} />
    </section>
  );
}

function IntakeCard({ ru, onDetails }: { ru: boolean; onDetails: () => void }) {
  const { data, isLoading, isError, refetch } = useIntakeTest();
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (isError)
    return <ErrorState text={ru ? "Не удалось загрузить тест впуска" : "Could not load the intake test"} onRetry={() => void refetch()} />;
  if (!data?.channels.length) return null;
  return (
    <div className={styles.card}>
      <h3>{ru ? `Тест: впуск ${data.sample} заявок` : `Test: admit ${data.sample} requests`}</h3>
      <dl className={styles.rows}>
        {data.channels.map((channel) => (
          <div key={channel.id}>
            <dt><span className={styles.testAvatar}><IconAvatar icon={channel.avatarPresentation} label={channel.title} decorative /></span>{channel.title}</dt>
            <dd>{channel.admitted} {ru ? "из" : "of"} {data.sample}</dd>
          </div>
        ))}
      </dl>
      {data.channels.every((channel) => channel.reachedAt) &&
        <button type="button" className={styles.more} onClick={onDetails}>{ru ? "Сравнить результаты" : "Compare the results"}</button>}
    </div>
  );
}

function TheoryCard({ ru, evidence, period }: { ru: boolean; evidence?: DashboardComparison["postcardTheory"]; period: DashboardPeriod }) {
  const { query, selected, isVp, selection, selectedEvidence, complete, busy } = useDashboardTheories({ evidence, period });
  const [verdict, setVerdict] = useState<DashboardTheoryOutcome>();
  const report = selectedEvidence?.periodReport;
  const items = useTheoryReportItems(report, ru);
  if (query.isLoading) return <Skeleton className="mt-3 h-40 w-full" />;
  if (query.isError)
    return <ErrorState text={ru ? "Не удалось загрузить тесты" : "Could not load experiments"} onRetry={() => void query.refetch()} />;
  if (!selected) return null;
  const day = (value: string) => new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", { day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(`${value}T00:00:00Z`)).replace(".", "");
  // Right after a verdict the card keeps the finished test and says how it ended.
  const state = !selected.endedOn ? (ru ? "сегодня, идёт" : "today, running")
    : `${day(selected.endedOn)}, ${selected.outcome === "SUCCESS" ? (ru ? "успешно" : "successful") : ru ? "неуспешно" : "unsuccessful"}`;
  const title = isVp ? (ru ? "ВП только в Листівках" : "Cross-promotion only in Listivky") : selected.title;
  return (
    <div className={styles.card}>
      <h3>{title}</h3>
      <p className={styles.caption}>{day(selected.startedOn)} – {state}</p>
      {isVp && (selection.isFetching ? <Skeleton className="mt-3 h-24 w-full" />
        : selection.isError
          ? <ErrorState text={ru ? "Не удалось загрузить метрики теста" : "Could not load experiment metrics"} onRetry={() => void selection.refetch()} />
          : report?.viewsReason === "no_posts"
            ? <p className={`${styles.caption} mt-3`}>
              {ru
                ? "Считать пока нечего: ни одного поста ВП за эти дни. После первого поста появятся просмотры, заявки, отписки и цены."
                : "Nothing to count yet: no cross-promotion posts in these days. Views, requests, unsubscribes and prices appear after the first post."}
            </p>
            : <dl className={styles.rows}>
              {items.map(({ label, value, detail }) => (
                <div key={label}><dt>{label}</dt><dd>{value}{detail && <small className="block">{detail}</small>}</dd></div>
              ))}
            </dl>)}
      {!selected.endedOn && query.data?.canManage && <div className={styles.verdict}>
        <Button variant="secondary" disabled={busy} onClick={() => setVerdict("SUCCESS")}>
          {ru ? "Успешно" : "Successful"}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => setVerdict("FAILURE")}>
          {ru ? "Неуспешно" : "Unsuccessful"}
        </Button>
      </div>}
      <Modal
        open={Boolean(verdict)}
        onClose={() => setVerdict(undefined)}
        title={verdict === "SUCCESS" ? (ru ? "Завершить тест успешно?" : "Finish the test as successful?") : ru ? "Завершить тест неуспешно?" : "Finish the test as unsuccessful?"}
        footer={<Button className="w-full" onClick={() => {
          if (verdict) complete.mutate({ id: selected.id, outcome: verdict });
          setVerdict(undefined);
        }}>{ru ? "Завершить" : "Finish"}</Button>}
      >
        <p className="text-sm text-neutral-300">
          {ru ? `«${title}» закончится сегодня. Открыть его снова нельзя.` : `“${title}” ends today. It cannot be opened again.`}
        </p>
      </Modal>
      {complete.isError && <p role="alert" className="mt-2 text-sm text-rose-300">
        {ru ? "Не удалось сохранить тест." : "Could not save the experiment."}
      </p>}
    </div>
  );
}
