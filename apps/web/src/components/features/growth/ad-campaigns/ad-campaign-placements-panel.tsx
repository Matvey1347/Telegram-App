"use client";

import type { AdPlacementCheckResult, AdPlacementObservationItem, CrossPromotionPlan } from "@telegram-system/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pagination } from "@/components/ui/pagination";
import { Button, Card } from "@/components/ui/primitives";
import { useAuth } from "@/hooks/use-auth";
import { adCampaignsApi } from "@/lib/api";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { adCampaignKeys } from "@/lib/query-keys";
import { useUiText, type UiText } from "@/i18n/ui-text";

const errors: Record<string, string> = {
  AD_PLACEMENT_ACCOUNT_MISSING: "Connect a Telegram account to read partner channels.",
};

const sources: Record<AdPlacementObservationItem["source"], string> = {
  SEARCH: "Found in channel posts",
  PUBLIC_FORWARD: "Public forward",
  MANUAL_LINK: "Added by hand",
};

const subjects = {
  campaign: {
    list: (id: string, page: number, pageSize: number) => adCampaignsApi.placements(id, { page, pageSize }),
    check: (id: string, channels: string[]) => adCampaignsApi.checkPlacements(id, { channels }),
    key: adCampaignKeys.placements,
    intro: "Posts with this campaign link in partner channels. Other placements may exist.",
    errors: {
      AD_PLACEMENT_LINK_MISSING: "This campaign has no invite link to search for.",
      AD_PLACEMENT_CHANNEL_MISSING: "Add a partner channel to the campaign or type its @username here.",
    },
  },
  plan: {
    list: (id: string, page: number, pageSize: number) => adCampaignsApi.planPlacements(id, { page, pageSize }),
    check: (id: string, channels: string[]) => adCampaignsApi.checkPlanPlacements(id, { channels }),
    key: adCampaignKeys.planPlacements,
    intro: "Partner posts with the invite link of this promotion. Other placements may exist.",
    errors: {
      AD_PLACEMENT_LINK_MISSING: "This promotion has no invite link to search for.",
      AD_PLACEMENT_CHANNEL_MISSING: "Add a partner channel to the promotion or type its @username here.",
    },
  },
};

function checkError(error: unknown, own: Record<string, string>, tx: UiText) {
  const code = (error as { response?: { data?: { message?: unknown } } }).response?.data?.message;
  return tx((typeof code === "string" && (own[code] ?? errors[code])) || "The channels could not be checked.");
}

function channelOutcome({ channel, status, found }: AdPlacementCheckResult["channels"][number], tx: UiText) {
  if (status === "UNAVAILABLE") return tx("{channel}: no access", { channel });
  if (status === "SKIPPED") return tx("{channel}: not checked, run again", { channel });
  const posts = tx(found === 1 ? "{channel}: {found} post found" : "{channel}: {found} posts found", { channel, found });
  return `${posts}${status === "PARTIAL" ? ` ${tx("(only the newest posts were read)")}` : ""}`;
}

export function placementPostUrl(
  item: Pick<AdPlacementObservationItem, "observedChannelTgId" | "observedChannelUsername" | "observedMessageId">,
) {
  const channel = item.observedChannelUsername ?? `c/${item.observedChannelTgId.replace(/^-100/, "")}`;
  return `https://t.me/${channel}/${item.observedMessageId}`;
}

/** A mutual promotion has partner posts to look for once it is no longer a draft. */
export function PlanPlacements({ plan }: { plan: Pick<CrossPromotionPlan, "id" | "kind" | "status"> | null }) {
  if (plan?.kind !== "DIRECT_MUTUAL" || plan.status === "DRAFT") return null;
  return <PlacementsPanel planId={plan.id} />;
}

/** Partner-channel posts that carry our link (R109). */
export function PlacementsPanel(props: { campaignId: string } | { planId: string }) {
  const tx = useUiText();
  const [subject, id] =
    "campaignId" in props ? [subjects.campaign, props.campaignId] : [subjects.plan, props.planId];
  const { workspace } = useAuth();
  const canCheck = workspaceCan(workspace?.access, "advertising.editAny");
  const queryClient = useQueryClient();
  const [{ page, pageSize }, setPaging] = useState({ page: 1, pageSize: 10 });
  const [channels, setChannels] = useState("");
  const { data, isLoading, isError } = useQuery({
    queryKey: subject.key(id, page, pageSize),
    queryFn: () => subject.list(id, page, pageSize),
  });
  const check = useMutation({
    mutationFn: () => subject.check(id, channels.split(/[\s,]+/).filter(Boolean)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: subject.key(id) }),
  });

  return (
    <Card>
      <h3 className="mb-1 text-lg font-semibold">{tx("Where it was published")}</h3>
      <p className="mb-3 text-sm text-slate-400">
        {tx(subject.intro)}{" "}
        {tx("New placements are also searched for automatically once a day during the first 3 days.")}
      </p>
      {canCheck ? (
        <form
          className="mb-3 flex flex-col gap-2 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            check.mutate();
          }}
        >
          <input
            aria-label={tx("Extra channels")}
            placeholder={tx("@channel, t.me/channel (optional)")}
            value={channels}
            onChange={(event) => setChannels(event.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm"
          />
          <Button type="submit" disabled={check.isPending}>
            {check.isPending ? tx("Checking...") : tx("Check channels")}
          </Button>
        </form>
      ) : null}
      {check.isError ? (
        <p role="alert" className="mb-3 text-sm text-rose-400">{checkError(check.error, subject.errors, tx)}</p>
      ) : null}
      {check.data ? (
        <ul className="mb-3 space-y-1 text-sm text-slate-400">
          {check.data.channels.map((row) => (
            <li key={row.channel}>{channelOutcome(row, tx)}</li>
          ))}
        </ul>
      ) : null}
      {isLoading ? <p className="text-sm text-slate-400">{tx("Loading...")}</p> : null}
      {isError ? <p className="text-sm text-rose-400">{tx("Placements could not be loaded.")}</p> : null}
      {data && !data.items.length ? (
        <p className="text-sm text-slate-400">{tx("Nothing found yet. This does not mean the post was not published.")}</p>
      ) : null}
      <ul className="space-y-2">
        {data?.items.map((item) => (
          <li key={item.id} className="flex flex-wrap justify-between gap-2 rounded border border-slate-800 p-3 text-sm">
            <a href={placementPostUrl(item)} target="_blank" rel="noreferrer" className="font-medium underline">
              {item.observedChannelTitle ?? item.observedChannelTgId}
            </a>
            <span className="text-slate-400">
              {item.messageDate ? new Date(item.messageDate).toLocaleString() : tx("date unknown")}
              {item.availability === "UNAVAILABLE" ? ` · ${tx("no longer available")}` : ""}
            </span>
            <span className="w-full text-xs text-slate-500">
              {`${tx(sources[item.source])} · ${tx("last seen {date}", { date: new Date(item.lastObservedAt).toLocaleString() })}`}
            </span>
          </li>
        ))}
      </ul>
      {data ? (
        <Pagination
          {...data.pagination}
          onPageChange={(next) => setPaging({ page: next, pageSize })}
          onPageSizeChange={(next) => setPaging({ page: 1, pageSize: next })}
        />
      ) : null}
    </Card>
  );
}
