"use client";

import { CalendarClock, Eye, RefreshCw, Send, UserPlus, UsersRound, type LucideIcon } from "lucide-react";
import type { CrossPromotionPendingPlacement, CrossPromotionPlan } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { TelegramChannelAvatarList } from "@/components/features/telegram/telegram/telegram-channel-avatar-list";
import { TelegramEntityAvatar } from "@/components/features/telegram/telegram/telegram-entity-avatar";
import { CardActionsMenu, CardMenuAction } from "@/components/ui/card-actions-menu";
import { WorkspaceJobProgress } from "@/components/ui/workspace-job-progress";
import { formatDateTime } from "@/lib/date-format";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useWorkspaceTimezone } from "@/hooks/use-workspace-timezone";
import { PromotionTypeBadge } from "./cross-promotion-create-steps";
import { placementDayMonth, placementDisplayTitle } from "./placement-link-name";
import { MutualPromotionFolderStatusBadge } from "./mutual-promotion/mutual-promotion-folder-status-badge";
import { useUiText } from "@/i18n/ui-text";
import { pendingPlacementLabel } from "./pending-placement-label";

export function CrossPromotionPlanCard({
  plan,
  onEdit,
  onDelete,
  onResume,
  onSendToBot,
  sendingToBot,
  onOpenPromo,
  onDismissPending,
  onCompletePending,
  canSchedule = true,
  v2 = false,
}: {
  plan: CrossPromotionPlan;
  /** Left out for a reader without the right; the card then only shows figures. */
  onEdit?: (plan: CrossPromotionPlan) => void;
  onDelete?: () => void;
  onResume?: (plan: CrossPromotionPlan) => void;
  onSendToBot?: (plan: CrossPromotionPlan) => void;
  sendingToBot?: boolean;
  onOpenPromo?: (promoId: string) => void;
  onDismissPending?: (pending: CrossPromotionPendingPlacement) => void;
  onCompletePending?: (pending: CrossPromotionPendingPlacement) => void;
  canSchedule?: boolean;
  v2?: boolean;
}) {
  const tx = useUiText();
  const workspaceTimezone = useWorkspaceTimezone();
  const i18n = useOptionalI18n();
  const ownPromotion = plan.kind === "OWN_CHANNELS";
  // The title and status share the first row; a partner card has room for everything in it from `sm` up.
  const secondRow = ownPromotion ? "order-2" : "order-2 sm:order-none";
  const publishingChannels = plan.publisherResults.map((channel) => ({
    id: channel.telegramChannelId,
    title: channel.title,
    photoUrl: channel.photoUrl,
  }));
  const edit = plan.status !== "CANCELLED" ? onEdit : undefined;
  const hasActions = Boolean(edit || onDelete || onResume || onSendToBot);
  const pending = plan.pendingPlacements ?? [];
  const mine = pending.filter((item) => item.side === "MINE").length;
  const partner = pending.filter((item) => item.side === "PARTNER").length;
  const partnerUsername = (plan.advertiser?.telegramUsername ?? plan.partnerTelegramUsername)?.replace(/^@+/, "").trim();
  const partnerPhotoUrl =
    plan.advertiser?.photoUrl || (partnerUsername ? `https://t.me/i/userpic/320/${partnerUsername}.jpg` : null);
  const partnerNick =
    partnerUsername ||
    plan.advertiser?.displayName?.trim() ||
    placementDisplayTitle(plan.title)?.split("//")[1] ||
    plan.title;
  const showPartnerAvatar = !ownPromotion && Boolean(plan.advertiser || partnerUsername);
  const publisherPlacements = plan.publicationPost.publisherPublications?.length
    ? plan.publicationPost.publisherPublications.flatMap((publication) => publication.placements)
    : (plan.publicationPost.publisherPlacements ?? []);
  const placementTimes = ownPromotion ? publisherPlacements.map(({ scheduledAt }) => scheduledAt) : [];
  const postsKept =
    ownPromotion &&
    plan.status === "COMPLETED" &&
    publisherPlacements.every(({ deleteAt }) => !deleteAt) &&
    plan.placementPostIds?.some(({ isPublishedInTelegram }) => isPublishedInTelegram);
  const cardScheduledAt = placementTimes.length
    ? placementTimes.reduce((earliest, current) =>
        Date.parse(current) < Date.parse(earliest) ? current : earliest,
      )
    : plan.scheduledAt;
  const displayTitle = ownPromotion ? null : `${placementDayMonth(cardScheduledAt)}//${partnerNick}`;
  const publisherViews = sumKnown(plan.publisherResults.map((channel) => channel.postViews));
  const targetViews = ownPromotion
    ? plan.targetResults.map((target) => target.publisherChannelId
        ? plan.publisherResults.find((channel) => channel.telegramChannelId === target.publisherChannelId)?.postViews ?? null
        : publisherViews)
    : splitPublisherViews(publisherViews, plan.targetResults);

  const channelList = publishingChannels.length ? (
    <TelegramChannelAvatarList channels={publishingChannels} ariaLabel={v2 ? `${i18n?.t("ads.channels") ?? tx("Channels")}: ${publishingChannels.length}` : tx("My channels: {count}", { count: publishingChannels.length })}
      countLabel={v2 ? `${i18n?.t("ads.channels") ?? tx("Channels")}: ${publishingChannels.length}` : undefined} />
  ) : null;

  return (
    <article className="group relative min-w-0 max-w-full break-inside-avoid rounded-2xl border border-neutral-800 bg-neutral-950/80 pb-3 transition duration-200 hover:border-neutral-700">
      {edit ? (
        <button
          type="button"
          aria-label={tx("Open promotion {title}", { title: plan.title })}
          className="absolute inset-0 rounded-2xl focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
          onClick={() => edit(plan)}
        />
      ) : null}
      <div className="pointer-events-none relative px-3 pt-3">
        <div className={`flex flex-wrap items-center gap-x-2 ${ownPromotion ? "" : "sm:flex-nowrap sm:items-start sm:justify-between sm:gap-3"}`}>
          <div className={ownPromotion ? "contents" : "contents sm:flex sm:min-w-0 sm:flex-wrap sm:items-center sm:gap-2"}>
            {showPartnerAvatar ? (
              <TelegramEntityAvatar
                imageUrl={partnerPhotoUrl}
                kind="person"
                alt=""
                size="xs"
                fallback={<span className="text-[10px] font-semibold uppercase leading-none">{Array.from(partnerNick.replace(/^@+/, ""))[0] ?? "?"}</span>}
              />
            ) : (
              <IconAvatar icon={plan.iconPresentation} label={plan.title} size="xs" className="shrink-0 rounded-full" />
            )}
            <h2 className={`min-w-16 flex-1 truncate font-semibold text-white ${ownPromotion ? "" : "sm:min-w-[7rem]"}`} title={displayTitle ?? plan.title}>{displayTitle ?? plan.title}</h2>
            <span className={`flex shrink-0 ${secondRow}`}><PromotionTypeBadge kind={plan.kind} /></span>
            {displayTitle ? null : <time
              dateTime={cardScheduledAt}
              className={`flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-neutral-400 ${secondRow}`}
            >
              <CalendarClock size={13} aria-hidden="true" />
              {formatDateTime(cardScheduledAt, undefined, workspaceTimezone)}
            </time>}
            {channelList ? <div className={`pointer-events-auto shrink-0 whitespace-nowrap ${secondRow}`}>{channelList}</div> : null}
          </div>
          <div className={`order-1 flex shrink-0 items-center gap-1 ${ownPromotion ? "" : "sm:order-none"}`}>
            {!plan.additionInterrupted && <MutualPromotionFolderStatusBadge status={plan.status} />}
            {hasActions ? <div className="pointer-events-auto">
              <CardActionsMenu
                label={tx("Actions for {title}", { title: plan.title })}
                editLabel={plan.status === "DRAFT" && !plan.lastError ? tx("Continue draft") : tx("Edit promotion")}
                onEdit={edit ? () => edit(plan) : undefined}
                onDelete={onDelete}
              >
              {plan.status === "DRAFT" && plan.lastError && onResume && !plan.activeJob && !plan.additionInterrupted ? (
                <CardMenuAction
                  label={tx("Continue scheduling")}
                  icon={<RefreshCw size={16} />}
                  onClick={() => onResume(plan)}
                />
              ) : null}
              {onSendToBot && plan.status !== "DRAFT" ? (
                <CardMenuAction
                  label={tx("Send confirmation to bot")}
                  disabled={sendingToBot}
                  icon={<Send size={16} />}
                  onClick={() => onSendToBot(plan)}
                />
              ) : null}
            </CardActionsMenu>
            </div> : null}
          </div>
          <span aria-hidden="true" className={`order-1 basis-full ${ownPromotion ? "" : "sm:hidden"}`} />
        </div>
        {postsKept ? (
          <p className="mt-1 text-[11px] text-neutral-400">
            {i18n?.t("ads.promotion_posts_kept") ?? tx("Posts remain published")}
          </p>
        ) : null}
      </div>

      {v2 && pending.length > 0 ? (
        <div className="pointer-events-none relative mx-4 mt-3 text-xs text-amber-200">
          <p className="pointer-events-none">{tx("Remaining: mine {mine}, partner {partner}", { mine, partner })}</p>
          {pending.some((item) => item.placements.length > 0) ? <p className="pointer-events-none mt-1 text-neutral-400">{tx("The suggested time is not reserved.")}</p> : null}
          {plan.status !== "CANCELLED" ? pending.map((item) => {
            const label = pendingPlacementLabel(plan, item, tx, workspaceTimezone);
            return <div key={item.id} className="mt-1 flex flex-wrap items-center justify-between gap-2 text-neutral-300">
              <span>{label}</span>
              <span className="pointer-events-auto flex flex-wrap gap-3">
                {onCompletePending && (item.side === "PARTNER" || canSchedule) && <button type="button" disabled={Boolean(plan.activeJob || (plan.additionInterrupted && plan.recoveryPendingId !== item.id))} className="rounded text-sky-200 underline focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50" aria-label={`${tx("Add post")}: ${label}`} onClick={() => onCompletePending(item)}>{tx("Add post")}</button>}
                {onDismissPending && <button type="button" disabled={Boolean(plan.activeJob)} className="rounded text-amber-200 underline focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50" aria-label={`${tx("No longer needed")}: ${label}`} onClick={() => onDismissPending(item)}>{tx("No longer needed")}</button>}
              </span>
            </div>;
          }) : null}
        </div>
      ) : null}

      {plan.additionInterrupted ? (
        <p role="alert" className="pointer-events-none relative mx-4 mt-3 rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-xs text-amber-200">
          {plan.recoveryPendingId && pending.some((item) => item.id === plan.recoveryPendingId)
            ? tx("The addition was interrupted. Check the post and time before retrying this publication.")
            : i18n?.t("ads.vp_addition_interrupted") ?? tx("Adding the partner post was interrupted. The post may have been sent to Telegram. Check Telegram before retrying; retry is unavailable until reconciliation.")}
        </p>
      ) : plan.activeJob ? (
        <WorkspaceJobProgress summary={plan.activeJob} className="pointer-events-none relative mx-4 mt-3" />
      ) : plan.status === "DRAFT" ? (
        <div
          className={`pointer-events-none relative mx-4 mt-3 rounded-lg border p-3 text-xs ${plan.lastError ? "border-rose-900/70 bg-rose-950/20 text-rose-200" : "border-blue-900/70 bg-blue-950/20 text-blue-100"}`}
        >
          <p className="font-medium">{plan.lastError ? tx("This placement was not scheduled.") : tx("Saved draft.")}</p>
          <p className={plan.lastError ? "mt-1 text-rose-300/80" : "mt-1 text-blue-200/80"}>
            {plan.lastError || (onEdit || onDelete) && tx("Continue it from any device, or delete the draft when it is no longer needed.")}
          </p>
        </div>
      ) : plan.lastError ? (
        <p role="alert" className="pointer-events-none relative mx-4 mt-3 break-words rounded-lg border border-amber-700 bg-amber-950/30 p-3 text-xs text-amber-200">
          {plan.lastError}
        </p>
      ) : null}

      {plan.targetResults.length ? (
        <div data-promotion-results className="pointer-events-none relative mx-3 mt-2 divide-y divide-neutral-800 overflow-hidden rounded-lg border border-neutral-800 bg-black/20" style={v2 ? { background: "transparent", border: 0 } : undefined}>
          {plan.targetResults.map((target, index) => (
            <div
              key={target.clientId ? `${target.clientId}:${target.publisherChannelId ?? ""}` : `target:${target.telegramChannelId}:${target.inviteLinkId}:${index}`}
              className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5 text-xs sm:gap-x-3"
            >
              <div className="flex w-full min-w-0 max-w-full items-center gap-1 sm:w-auto sm:max-w-[45%] sm:shrink-0" title={target.title}>
                <TelegramEntityAvatar imageUrl={target.photoUrl} kind="channel" alt="" size="xs" />
                <span className="truncate font-medium text-neutral-100">{target.title}
                  {target.publisherChannelId ? ` · ${plan.publisherResults.find((channel) => channel.telegramChannelId === target.publisherChannelId)?.title ?? ""}` : ""}
                </span>
              </div>
              <Stat
                label={i18n?.t("ads.vp_peak_requests") ?? tx("Peak requests")}
                showLabel
                icon={UsersRound}
                value={target.peakRequestedCount?.toLocaleString() ?? "—"}
              />
              <Stat
                label={i18n?.t("ads.vp_joined_via_link") ?? tx("Joined via link")}
                showLabel
                icon={UserPlus}
                value={target.currentJoinedCount?.toLocaleString() ?? "—"}
                tone="text-emerald-300"
              />
              <Stat
                label={ownPromotion || plan.targetResults.length === 1 ? tx("Actual views") : tx("Allocated placement views")}
                icon={Eye}
                value={targetViews[index]?.toLocaleString() ?? "—"}
              />
              <PromoLink
                promoId={target.promoId}
                icon={target.promoIconPresentation}
                title={target.promoTitle}
                onOpenPromo={onOpenPromo}
              />
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}

function sumKnown(values: Array<number | null>) {
  const known = values.filter((value): value is number => value != null);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

function splitPublisherViews(total: number | null, targets: CrossPromotionPlan["targetResults"]) {
  if (total == null || !targets.length) return targets.map(() => null);
  const byChannel = new Map<string, CrossPromotionPlan["targetResults"]>();
  for (const target of targets) {
    const channelTargets = byChannel.get(target.telegramChannelId) ?? [];
    channelTargets.push(target);
    byChannel.set(target.telegramChannelId, channelTargets);
  }
  const channelShare = Math.floor(total / byChannel.size);
  let extra = total % byChannel.size;
  const byTarget = new Map<CrossPromotionPlan["targetResults"][number], number>();
  for (const rows of byChannel.values()) {
    const views = channelShare + (extra-- > 0 ? 1 : 0);
    rows.forEach((row, index) => {
      byTarget.set(row, Math.floor(views / rows.length) + (index < views % rows.length ? 1 : 0));
    });
  }
  return targets.map((target) => byTarget.get(target) ?? null);
}

function PromoLink({
  promoId,
  icon,
  title,
  onOpenPromo,
}: {
  promoId: string | null;
  icon: CrossPromotionPlan["targetResults"][number]["promoIconPresentation"];
  title: string;
  onOpenPromo?: (promoId: string) => void;
}) {
  const tx = useUiText();
  const content = (
    <>
      <IconAvatar
        icon={icon}
        label={title}
        size="xs"
        className="shrink-0 rounded-full"
      />
      <span className="min-w-0 truncate">{title}</span>
    </>
  );
  const className =
    "inline-flex min-w-0 max-w-full shrink items-center gap-1 truncate rounded-full border border-neutral-700 bg-neutral-900 px-2 py-0.5 text-left text-neutral-200";
  return promoId && onOpenPromo ? (
    <button
      type="button"
      onClick={() => onOpenPromo(promoId)}
      title={tx("Promo: {title}. Click to open its preview.", { title })}
      className={`pointer-events-auto ${className} hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
    >
      {content}
    </button>
  ) : (
    <div className={className} title={title}>{content}</div>
  );
}

function Stat({
  label,
  icon: Icon,
  value,
  tone = "text-neutral-200",
  showLabel = false,
}: {
  label: string;
  icon: LucideIcon;
  value: string;
  tone?: string;
  showLabel?: boolean;
}) {
  return (
    <span
      role="img"
      aria-label={`${label}: ${value}`}
      title={`${label}: ${value}`}
      className={`inline-flex min-w-0 max-w-full items-center gap-1 font-medium tabular-nums ${tone}`}
    >
      <Icon size={13} aria-hidden="true" className="shrink-0" />
      <span aria-hidden="true" className="min-w-0 break-words">{showLabel ? <span className="mr-1 text-neutral-400">{label}</span> : null}{value}</span>
    </span>
  );
}
