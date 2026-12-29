import { Card } from "@/components/ui/primitives";
import type { AdCampaignRetention } from "@/lib/api-types/growth/ad-campaigns";
import { useUiText } from "@/i18n/ui-text";

const percent = (rate: number | null) =>
  rate == null ? "-" : `${(rate * 100).toFixed(1)}%`;

/** Share of subscribers from this campaign still in the channel 1/7/30 days after joining. */
export function RetentionPanel({
  data,
  isLoading,
}: {
  data?: AdCampaignRetention;
  isLoading?: boolean;
}) {
  const tx = useUiText();
  return (
    <Card>
      <h3 className="mb-1 text-lg font-semibold">{tx("Retention")}</h3>
      <p className="mb-3 text-sm text-slate-400">
        {data ? tx("Joined via campaign links: {joined}", { joined: data.joined }) : tx("Subscribers still in the channel after joining.")}
      </p>
      {isLoading || !data ? (
        <p className="text-sm text-slate-400">{isLoading ? tx("Loading...") : "-"}</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3">
          {data.retention.map((point) => (
            <div key={point.days} className="rounded border border-slate-800 p-3">
              <p className="text-xs uppercase tracking-wide text-slate-500">
                {tx("{days}d", { days: point.days })}
              </p>
              <p className="text-xl font-semibold">{percent(point.rate)}</p>
              <p className="text-xs text-slate-400">
                {tx("{retained} of {eligible}", { retained: point.retained, eligible: point.eligible })}
              </p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
