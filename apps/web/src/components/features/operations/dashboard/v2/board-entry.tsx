"use client";

import { Fragment } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { IconAvatar } from "@/components/icons/icon-avatar";
import type { TelegramChannelNetworkOption } from "@telegram-system/shared";
import { channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { chosenFormat, duration, formatCheck, shortFormat, type DayItem } from "./day-calendar-model";
import { NameAvatar } from "./name-avatar";
import styles from "./day-board.module.css";

const sum = (values: (number | null | undefined)[]) => values.some((value) => value != null)
  ? values.reduce<number>((total, value) => total + (value ?? 0), 0) : null;

/** 8716 → "8.7к". */
export function shortCount(value: number, ru: boolean) {
  if (value < 1000) return String(Math.round(value));
  const thousands = value / 1000;
  return `${thousands < 10 ? Math.round(thousands * 10) / 10 : Math.round(thousands)}${ru ? "к" : "k"}`;
}

/** The whole deal's price in the channels shown here, or null when hidden, free or in mixed currencies. */
export function entryMoney(items: DayItem[], ru: boolean) {
  const priced = items.flatMap(({ ad }) => (ad?.price && ad.currency ? [{ price: Number(ad.price), currency: ad.currency }] : []));
  const total = Math.round((sum(priced.map(({ price }) => price)) ?? 0) * 100) / 100;
  if (!total || new Set(priced.map(({ currency }) => currency)).size !== 1) return null;
  return new Intl.NumberFormat(ru ? "ru-RU" : "en-US", {
    style: "currency", currency: priced[0].currency, currencyDisplay: "narrowSymbol",
    minimumFractionDigits: Number.isInteger(total) ? 0 : 2, maximumFractionDigits: 2,
  }).format(total);
}

/** One publication, or one deal or VP that takes the same time in several channels. */
export function BoardEntry({ items, titles, network, timezone, ru, covers, showTime = false, onOpenSale, onOpenPost }: {
  items: DayItem[];
  /** Channel names, in the order of `items`. */
  titles: string[];
  /** The network these channels make up, named instead of their list. */
  network?: Pick<TelegramChannelNetworkOption, "name" | "iconPresentation">;
  timezone: string; ru: boolean; covers?: boolean; showTime?: boolean;
  /** Without them the block only shows and explains itself. */
  onOpenSale?: (saleId: string) => void;
  onOpenPost?: (item: DayItem) => void;
}) {
  const t = (russian: string, english: string) => (ru ? russian : english);
  const checks = items.map(({ ad }) => ad && formatCheck(ad, ru));
  // A block is as good as its worst channel.
  const shortTop = items.findIndex(({ ad }, index) => checks[index]?.state === "bad" && ad?.reason === "TOP_SHORT" && ad.coveredBy);
  const worst = shortTop >= 0 ? shortTop : Math.max(0, checks.findIndex((check) => check?.state === "bad"));
  const item = items[worst];
  const { ad, kind } = item;
  const check = checks[worst];
  const bad = covers || check?.state === "bad";
  const partner = items.find((row) => row.ad?.partner ?? row.promotion?.partner);
  const who = partner?.ad?.partner ?? partner?.promotion?.partner ?? null;
  const name = who?.name ?? item.title;
  const time = channelLocalTime(item.at, timezone);
  const kindName = { AD: t("Реклама", "Ad"), VP: t("ВП", "VP"), CONTENT: t("пост", "post") }[kind];
  // A deal paid per request is agreed without a sum, so «оплачено» would say nothing.
  const leads = ad?.leads;
  const paid = ad?.paid == null || (leads && ad.paid) ? null : ad.paid ? t("оплачено", "paid") : t("ждёт оплату", "unpaid");
  const payment = paid && ad?.paid && !leads ? <span className={styles.tipPaid} data-payment="paid">{paid}</span> : paid;
  const money = entryMoney(items, ru);
  const advertised = [...new Set(items.flatMap((row) => row.ad?.leads?.channel ?? []))].join(", ");
  const advertisedRows = items.flatMap((row) => row.advertisedChannels ?? []);
  const idsByTitle = new Map<string, Set<string>>();
  for (const { title, channelId } of advertisedRows) if (channelId) {
    const ids = idsByTitle.get(title) ?? new Set<string>();
    ids.add(channelId); idsByTitle.set(title, ids);
  }
  const advertisedByTitle = new Map<string, { title: string; photoUrl: string | null; channelId?: string }>();
  for (const channel of advertisedRows) {
    const ids = idsByTitle.get(channel.title);
    const id = channel.channelId ?? (ids?.size === 1 ? [...ids][0] : undefined);
    const key = id ? `id:${id}` : `title:${channel.title}`;
    if (!advertisedByTitle.get(key)?.photoUrl) advertisedByTitle.set(key, channel);
  }
  const advertisedChannels = [...advertisedByTitle.values()];
  if (!advertisedChannels.length && advertised) advertisedChannels.push({ title: advertised, photoUrl: null });
  const advertisedAvatar = advertisedChannels[0];
  const perRequest = leads?.unitPrice && Number(leads.unitPrice) > 0
    ? new Intl.NumberFormat(ru ? "ru-RU" : "en-US", { style: "currency", currency: leads.currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(leads.unitPrice))
    : null;
  const requests = leads && [
    leads.count && perRequest ? `${leads.count} × ${perRequest}` : perRequest ? t(`по ${perRequest}`, `${perRequest} each`) : leads.count ?? t("оплата за каждую", "paid per request"),
    // With a sum the «Сумма» row already says whether it is paid.
    !money && paid,
  ].filter(Boolean).join(", ");
  const views = kind === "CONTENT" ? null : sum(items.map((row) => row.ad?.expectedViews ?? row.expectedViews));
  const arrivals = item.promotion?.arrivals ?? null;
  const format = ad && chosenFormat(ad, ru);
  const next = check?.state === "bad" && ad?.reason === "TOP_SHORT" ? ad.coveredBy : undefined;
  const nextTime = next && channelLocalTime(next.at, timezone);
  const kindOfNext = (kind: "AD" | "VP" | "CONTENT") => ({ AD: t("другая реклама", "another ad"), VP: t("ВП", "a VP"), CONTENT: t("обычный пост", "an ordinary post") })[kind];
  const nextKind = next && kindOfNext(next.kind);
  const nextOut = next?.status === "PUBLISHED";
  // The reason in plain words: "on top 10 min: at 12:10 an ordinary post comes out".
  const verb = next && (nextOut ? t(next.kind === "CONTENT" ? "вышел" : "вышла", "came out") : t("выйдет", "comes out"));
  const closes = next && t(`в ${nextTime} ${verb} ${nextKind}`, `at ${nextTime} ${nextKind} ${verb}`);
  const onTop = ad?.actualTopMinutes ?? ad?.projectedTopMinutes;

  const label = [
    ...(network ? [network.name] : titles), time, [kindName, name].filter(Boolean).join(" "), format, [check?.text, closes].filter(Boolean).join(": "), leads ? t("заявки", "requests") : null, paid, money,
    views && `≈ ${shortCount(views, ru)} ${t("просм.", "views")}`, advertisedChannels.length && `${t("Рекламируем", "Advertises")}: ${advertisedChannels.map(({ title }) => title).join(", ")}`, covers && t("перекрывает топ рекламы", "covers ad"),
  ].filter(Boolean).join(", ");
  const tone = kind === "VP" ? "vp" : kind === "CONTENT" ? "post" : ad?.paid == null ? "plain" : ad.paid ? "paid" : "waiting";
  const weeklyAd = covers !== undefined && kind === "AD";
  const small = kind === "CONTENT" || (covers !== undefined && (kind !== "AD" || !advertisedAvatar));
  const props = {
    className: styles.entry, "data-tone": tone, "data-bad": bad, "data-tall": items.length > 1 || undefined,
    "aria-label": label,
  };
  const content = small ? <>
    {showTime && <small>{time}</small>}
    <b>{kind === "AD" ? t("Рекл.", "Ad") : kindName}</b>
    {ad && shortFormat(ad, ru).map((text, index) => text && <small key={index} data-check={index ? check!.state : undefined}>{text}</small>)}
  </> : <>
    {(who || (advertisedAvatar && items.length === 1)) && <span className={styles.face}>{who && <NameAvatar name={who.name} photoUrl={who.photoUrl} channel />}
      {advertisedAvatar && <span className={styles.miniAdvertised} data-solo={!who || undefined} data-advertised-avatar><NameAvatar name={advertisedAvatar.title} photoUrl={advertisedAvatar.photoUrl} channel /></span>}</span>}
    <span className={styles.facts}>
      {showTime && <small>{time}</small>}
      {weeklyAd && <small>{t("Рекл.", "Ad")}</small>}
      <b>{kind === "VP" && !who ? kindName : name || kindName}</b>
      {money && <small className={closes ? styles.roomy : undefined}>{money}</small>}
      {views != null && <small className={styles.more}>≈ {shortCount(views, ru)}</small>}
      {!weeklyAd && format && <small className={`${styles.more} ${closes ? styles.format : ""}`}>{format}</small>}
      {weeklyAd && ad && shortFormat(ad, ru).map((text, index) => text && <small key={index} data-check={index ? check!.state : undefined}>{text}</small>)}
      {arrivals != null && <small>+{shortCount(arrivals, ru)}</small>}
      {closes ? <>
        <small data-check="bad" className={styles.closes}>{t(`в ${nextTime}`, `at ${nextTime}`)} {{ AD: t("реклама", "ad"), VP: t("ВП", "VP"), CONTENT: t("пост", "post") }[next.kind]}</small>
        <small data-check="bad" className={styles.closesFull}>
          {onTop != null && `${t("в топе", "on top")} ${duration(onTop, ru)}: `}
          {ru ? <>в {nextTime} <span className={styles.verb}>{verb} </span>{nextKind}</> : <>at {nextTime} {nextKind}<span className={styles.verb}> {verb}</span></>}
        </small>
      </> : !weeklyAd && ad && check?.state === "bad" && <small data-check="bad">{shortFormat(ad, ru)[1]}</small>}
    </span>
    {advertisedAvatar && <span className={styles.advertisedAvatar}><NameAvatar name={advertisedAvatar.title} photoUrl={advertisedAvatar.photoUrl} channel /></span>}
  </>;

  const body = ad?.paid != null && onOpenSale ? <button type="button" {...props} onClick={() => onOpenSale(ad.adSaleId)}>{content}</button>
    : item.managedPostId && !ad && onOpenPost ? <button type="button" {...props} onClick={() => onOpenPost(item)}>{content}</button>
    : <span role="img" tabIndex={0} {...props}>{content}</span>;

  // «@Dimaa0022» and @dimaa0022 are one and the same: shown once.
  const handle = who?.username && who.username.toLowerCase() !== who.name.replace(/^@/, "").toLowerCase() ? who.username : null;

  const row = (title: string, value: React.ReactNode, wrong?: boolean) => value && (
    <span className={styles.tipRow} data-bad={wrong || undefined}><span>{title}</span><b>{value}</b></span>
  );
  return (
    <Tooltip className={styles.tipHost} content={
      <span className={styles.tip}>
        <span className={styles.tipHead}>
          {who && <NameAvatar name={who.name} photoUrl={who.photoUrl} channel />}
          <span><b>{name || kindName}</b>{handle && <small>@{handle}</small>}</span>
        </span>
        {row(kindName.replace(/^./, (letter) => letter.toUpperCase()), time)}
        {network ? row(t("Сеть", "Network"), <span className={styles.tipIdentity}>{network.iconPresentation && <IconAvatar icon={network.iconPresentation} size="xs" decorative plain bordered={false} />}<span>{network.name}</span></span>)
          : row(items.length > 1 ? t("Каналы", "Channels") : t("Канал", "Channel"), items.length > 1 ? `${items.length}: ${titles.join(", ")}` : titles[0])}
        {row(t("Сумма", "Price"), money && <>{money}{paid && <>{ad?.paid && !leads ? " " : ", "}{payment}</>}</>)}
        {advertisedChannels.length > 0 && row(t("Рекламируем", "Advertises"), <span className={styles.tipChannels}>{advertisedChannels.map(({ title, photoUrl, channelId }) =>
          <span key={channelId ?? title} className={styles.tipIdentity}><span className={styles.tipChannelAvatar}><NameAvatar name={title} photoUrl={photoUrl} channel /></span><span title={title}>{title}</span></span>)}</span>)}
        {leads ? row(t("Заявки", "Requests"), requests) : !money && row(t("Оплата", "Payment"), payment)}
        {row(t("Просмотры", "Views"), views != null && `≈ ${shortCount(views, ru)}`)}
        {row(t("Приход", "Arrivals"), arrivals != null && `+${arrivals}`)}
        {row(t("Формат", "Format"), format)}
        {ad && row(t("Топ", "Top"), [items.length > 1 && check?.state === "bad" && titles[worst], check?.text].filter(Boolean).join(": "), check?.state === "bad")}
        {next && row(t("Перекроет", "Covered by"), [`${nextTime}, ${nextKind}`, next.title].filter(Boolean).join(": "), true)}
        {checks.map((other, index) => {
          if (index === worst || other?.state !== "bad") return null;
          const otherAd = items[index].ad;
          const covering = otherAd?.reason === "TOP_SHORT" && otherAd.coveredBy;
          return <Fragment key={items[index].id}>
            {row(t("Нарушение", "Violation"), [titles[index], other.text].filter(Boolean).join(": "), true)}
            {covering && row(t("Перекроет", "Covered by"), [titles[index], `${channelLocalTime(covering.at, timezone)}, ${kindOfNext(covering.kind)}`, covering.title].filter(Boolean).join(": "), true)}
          </Fragment>;
        })}
        {covers && row(t("Внимание", "Attention"), t("перекрывает топ рекламы", "covers an ad on top"), true)}
      </span>
    }>{body}</Tooltip>
  );
}
