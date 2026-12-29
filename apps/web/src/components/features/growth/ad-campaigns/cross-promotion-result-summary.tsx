import type { CrossPromotionPlan } from "@telegram-system/shared";
import { useUiText } from "@/i18n/ui-text";

export function CrossPromotionResultSummary({
  plan,
}: {
  plan: CrossPromotionPlan;
}) {
  const tx = useUiText();
  const distinctLinks = [...new Map(plan.targetResults.map((target) => [target.inviteLinkId, target])).values()];
  const duringPlacement = distinctLinks.reduce(
    (sum, target) => sum + target.joinedCount + target.requestedCount,
    0,
  );
  const audienceDecline = plan.publisherResults.reduce(
    (sum, channel) => sum + (channel.subscribersLost ?? 0),
    0,
  );
  const views = plan.publisherResults.reduce(
    (sum, channel) => sum + (channel.postViews ?? 0),
    0,
  );
  return (
    <div
      className="mt-3 border-t border-white/10 px-4 py-3"
      aria-label={tx("Mutual-promotion result")}
    >
      <p className="text-[10px] font-medium uppercase tracking-wide text-neutral-500">
        {tx("Mutual-promotion result")}
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 text-[10px] sm:grid-cols-3">
        <ResultStat
          label={tx("Own publications")}
          value={`${plan.placementPostIds.length} · ${tx("{count} channels", { count: plan.publisherResults.length })}`}
        />
        <ResultStat label={tx("Views")} value={views.toLocaleString()} />
        <ResultStat
          label={tx("During placement")}
          value={`+${duringPlacement.toLocaleString()}`}
          tone="text-emerald-300"
        />
        <ResultStat
          label={tx("Audience decline")}
          value={`≈${audienceDecline.toLocaleString()}`}
          tone="text-rose-300"
        />
      </dl>
    </div>
  );
}

function ResultStat({
  label,
  value,
  tone = "text-neutral-200",
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-neutral-600">{label}</dt>
      <dd className={`truncate font-medium tabular-nums ${tone}`}>{value}</dd>
    </div>
  );
}
