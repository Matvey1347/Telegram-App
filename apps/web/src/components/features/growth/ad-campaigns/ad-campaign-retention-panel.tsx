import { Card } from "@/components/ui/primitives";
import type { AdCampaignRetention } from "@/lib/api-types/growth/ad-campaigns";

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
  return (
    <Card>
      <h3 className="mb-1 text-lg font-semibold">Retention</h3>
      <p className="mb-3 text-sm text-slate-400">
        {data ? `Joined via campaign links: ${data.joined}` : "Subscribers still in the channel after joining."}
      </p>
      {isLoading || !data ? (
        <p className="text-sm text-slate-400">{isLoading ? "Loading..." : "-"}</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3">
          {data.retention.map((point) => (
            <div key={point.days} className="rounded border border-slate-800 p-3">
              <p className="text-xs uppercase tracking-wide text-slate-500">
                {point.days}d
              </p>
              <p className="text-xl font-semibold">{percent(point.rate)}</p>
              <p className="text-xs text-slate-400">
                {point.retained} of {point.eligible}
              </p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
