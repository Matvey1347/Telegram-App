"use client";

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "@/components/navigation/link";
import { useQuery } from "@tanstack/react-query";
import type { DashboardTodo } from "@telegram-system/shared";
import { ChevronRight, CircleDollarSign, FileText, Send, type LucideIcon } from "lucide-react";
import { SlideSheet } from "@/components/layout/v2/create-sheet";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { ErrorState, Skeleton } from "@/components/ui/primitives";
import { useAuth } from "@/hooks/use-auth";
import { getDashboardTodos, telegramSystemBotApi } from "@/lib/api";
import { channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { dashboardKeys, telegramSystemBotKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { dayLabel } from "./day-calendar-model";
import styles from "./today-v2.module.css";
import type { DayCalendar } from "./use-day-calendar";

const FIRST_TODOS = 3;
const FIRST_PLACES = 3;
/** The API lists at most this many of one kind. */
const KIND_LIMIT = 100;
const ADS_PAGE = "/ad-campaigns?section=mutual-promotion";

/** "To do": debts, ads and VPs without a post, bot posts without a channel. One read; a row opens the thing itself. */
export function DayTodos({ calendar: { days, timezone }, onOpenSale }: { calendar: Pick<DayCalendar, "days" | "timezone">; onOpenSale: (saleId: string) => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { workspace } = useAuth();
  const [listOpen, setListOpen] = useState(false);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: dashboardKeys.todos(workspace?.id ?? ""), queryFn: getDashboardTodos, enabled: Boolean(workspace?.id), staleTime: 0,
  });
  const bot = useQuery({
    queryKey: telegramSystemBotKeys.connection(), queryFn: telegramSystemBotApi.connection,
    enabled: Boolean(data?.items.some(({ kind }) => kind === "BOT_POST")),
  });
  const botName = bot.data?.botUsername?.replace(/^@+/, "");
  const when = (at: string) => `${dayLabel(at, days, timezone, ru)} ${channelLocalTime(at, timezone)}`;
  const title = ru ? "Нужно сделать" : "To do";

  const describe = (todo: DashboardTodo): { Icon: LucideIcon; tone: string; text: string; caption: ReactNode } => {
    if (todo.kind === "UNPAID") {
      const lead = todo.leads ? (ru ? "Заявки не оплачены" : "Requests not paid") : todo.partlyPaid ? (ru ? "Оплатил часть" : "Paid in part") : (ru ? "Не оплатил" : "Not paid");
      const left = todo.amount
        ? <>{ru ? "осталось" : "left:"} <DisplayMoneyAmount money={{ amount: todo.amount, currency: todo.currency }} compact={false} trimZeroCents /></>
        : ru ? "сумма не указана" : "no amount set";
      return { Icon: CircleDollarSign, tone: "waiting", text: `${lead}: ${todo.title}`, caption: <>{left}{todo.at && `, ${ru ? "выход" : "out"} ${when(todo.at)}`}</> };
    }
    if (todo.kind === "BOT_POST")
      return { Icon: Send, tone: "vp", text: ru ? "Пост из бота ждёт канал" : "A post from the bot waits for a channel", caption: todo.text || (ru ? "без текста" : "no text") };
    const noPost = ru ? "Нет поста" : "No post";
    if (todo.kind === "VP_WITHOUT_POST")
      return { Icon: FileText, tone: "post", text: `${noPost}: ${ru ? "ВП" : "VP"} · ${todo.title}`, caption: todo.at ? `${ru ? "выход" : "out"} ${when(todo.at)}` : ru ? "дата не выбрана" : "no date yet" };
    const more = todo.places.length - FIRST_PLACES;
    const places = todo.places.slice(0, FIRST_PLACES).map(({ channel, at }) => `${channel}, ${when(at)}`).join("; ");
    return { Icon: FileText, tone: "post", text: `${noPost}: ${ru ? "Реклама" : "Ad"} · ${todo.title}`, caption: more > 0 ? `${places}; ${ru ? "ещё" : "more:"} ${more}` : places };
  };

  const row = (todo: DashboardTodo) => {
    const { Icon, tone, text, caption } = describe(todo);
    const id = "saleId" in todo ? todo.saleId : todo.id;
    const key = `${todo.kind} ${id}`;
    const content = <>
      <span className={styles.icon} data-tone={tone}><Icon size={20} strokeWidth={1.8} aria-hidden /></span>
      <span className={styles.grow}><b className={styles.rowTitle}>{text}</b><span className={styles.caption}>{caption}</span></span>
      <ChevronRight size={16} aria-hidden className={styles.chevron} />
    </>;
    const close = () => setListOpen(false);
    if ("saleId" in todo) return <button key={key} type="button" className={styles.row} onClick={() => { close(); onOpenSale(todo.saleId); }}>{content}</button>;
    if (todo.kind === "VP_WITHOUT_POST")
      return <Link key={key} href={`${ADS_PAGE}&${todo.folder ? "folderId" : "planId"}=${encodeURIComponent(id)}`} prefetch={false} className={styles.row} onClick={close}>{content}</Link>;
    // The channel is chosen in the chat with the bot.
    return botName
      ? <a key={key} href={`https://t.me/${encodeURIComponent(botName)}`} target="_blank" rel="noreferrer" className={styles.row} onClick={close}>{content}</a>
      : <div key={key} className={styles.row}>{content}</div>;
  };

  const items = data?.items ?? [];
  const rest = (data?.total ?? 0) - items.length;
  const promotionsCut = items.filter(({ kind }) => kind === "VP_WITHOUT_POST").length >= KIND_LIMIT;
  return (
    <section aria-label={title} className={styles.todos}>
      <h2 className={styles.blockTitle}>{title}</h2>
      {isLoading ? <Skeleton className={styles.todosSkeleton} />
        : isError && !data ? <ErrorState text={ru ? "Не удалось загрузить список дел" : "Could not load the to-do list"} onRetry={() => void refetch()} />
        : !items.length ? <p className={styles.empty}>{!workspace?.access?.isOwner ? (ru ? "Всё сделано." : "All done.") : ru ? "Всё сделано: долгов и рекламы без поста нет." : "All done: no debts and no ads without a post."}</p>
        : items.slice(0, FIRST_TODOS).map(row)}
      {data && data.total > FIRST_TODOS && (
        <button type="button" className={styles.all} aria-haspopup="dialog" onClick={() => setListOpen(true)}>{ru ? "Показать все" : "Show all"}: {data.total}</button>
      )}
      {data && createPortal(
        <SlideSheet id="v2-todos" open={listOpen} onClose={() => setListOpen(false)} heading={title}>
          {listOpen && <>
            {items.map(row)}
            {rest > 0 && (promotionsCut
              ? <p className={styles.empty}>{ru ? "Ещё не показано" : "Not shown"}: {rest}</p>
              : <Link href="/ad-sales/sales" prefetch={false} className={styles.all}>{ru ? "Остальное в продажах" : "The rest is in Sales"}: {rest}</Link>)}
            <Link href="/settings/notifications" prefetch={false} className={styles.row} onClick={() => setListOpen(false)}>
              <b className={`${styles.grow} ${styles.rowTitle}`}>{ru ? "Настройки уведомлений" : "Notification settings"}</b>
              <ChevronRight size={16} aria-hidden className={styles.chevron} />
            </Link>
          </>}
        </SlideSheet>,
        document.body,
      )}
    </section>
  );
}
