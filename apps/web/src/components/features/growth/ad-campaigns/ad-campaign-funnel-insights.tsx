"use client";

import { useMutation } from "@tanstack/react-query";
import { Button, Card } from "@/components/ui/primitives";
import { adCampaignsApi } from "@/lib/api";
import { apiErrorMessage } from "@/lib/http/api-client";
import type { AdCampaign } from "@/lib/api-types/growth/ad-campaigns";
import { BOTTLENECK_LABELS, formatNumber } from "./ad-campaign-detail-panels";
import { useUiText } from "@/i18n/ui-text";

/** Funnel of every invite link plus the on-demand AI explanation of the computed numbers. */
export function AdCampaignFunnelInsights({ campaign }: { campaign: AdCampaign }) {
  const tx = useUiText();
  const links = campaign.analytics?.linkFunnels ?? [];
  const judged = [campaign.analytics?.bottleneck, ...links.map((link) => link.bottleneck)];
  const canExplain = judged.some((result) => result && result.status !== "insufficient_data");
  const explanation = useMutation({ mutationFn: () => adCampaignsApi.explainFunnel(campaign.id) });
  if (!links.length && !canExplain) return null;
  return (
    <Card>
      <h3 className="mb-1 text-lg font-semibold">{tx("Funnel by invite link")}</h3>
      <p className="mb-3 text-sm text-slate-400">{tx("Views are counted per post, so links start at join requests (approved and pending).")}</p>
      <div className="space-y-2">
        {links.map((link) => (
          <div key={link.inviteLinkId} className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 text-sm">
            <p className="mb-1 break-words font-medium text-white">{link.name || tx("Invite link")}</p>
            <dl className="flex flex-wrap gap-x-4 gap-y-1 text-slate-400">
              <div className="flex gap-1"><dt>{tx("Requests")}</dt><dd className="text-slate-200">{formatNumber(link.requests)}</dd></div>
              <div className="flex gap-1"><dt>{tx("Subscribers")}</dt><dd className="text-slate-200">{formatNumber(link.subscribers)}</dd></div>
              <div className="flex gap-1">
                <dt>{tx("Retention 7d")}</dt>
                <dd className="text-slate-200">{link.retention7d == null ? "-" : `${(link.retention7d * 100).toFixed(1)}%`}</dd>
              </div>
              <div className="flex gap-1">
                <dt>{tx("Bottleneck")}</dt>
                <dd className="text-slate-200">
                  {link.bottleneck.bottleneck
                    ? tx(BOTTLENECK_LABELS[link.bottleneck.bottleneck])
                    : link.bottleneck.status === "ok" ? tx("None") : tx("Not enough data")}
                </dd>
              </div>
            </dl>
          </div>
        ))}
      </div>
      <div className="mt-3 space-y-2 text-sm">
        {canExplain ? (
          <Button type="button" disabled={explanation.isPending} onClick={() => explanation.mutate()}>
            {explanation.isPending ? tx("Explaining...") : tx("Explain funnel")}
          </Button>
        ) : (
          <p className="text-slate-400">{tx("Not enough data for an explanation yet.")}</p>
        )}
        {explanation.error ? <p className="text-rose-300">{apiErrorMessage(explanation.error)}</p> : null}
        {explanation.data ? (
          <div className="space-y-2 text-slate-200">
            <p>{explanation.data.explanation}</p>
            {explanation.data.hypotheses.length ? (
              <>
                <p className="text-xs uppercase tracking-wide text-slate-500">{tx("AI hypotheses to test")}</p>
                <ul className="list-disc space-y-1 pl-5">
                  {explanation.data.hypotheses.map((hypothesis) => <li key={hypothesis}>{hypothesis}</li>)}
                </ul>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}
