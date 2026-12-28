import { StatusPill } from "@/components/ui/primitives";
import { StatusPill as StatusPillV2 } from "@/components/ui/v2/primitives";
import { useBotAdsText } from "./use-bot-ads-text";

const known = {
  DRAFT: ["botAds.DRAFT", "muted"],
  SCHEDULED: ["botAds.SCHEDULED", "info"],
  PUBLISHING: ["botAds.PUBLISHING", "waiting"],
  PUBLISHED: ["botAds.PUBLISHED", "paid"],
  FAILED: ["botAds.FAILED", "error"],
} as const;

/** State of a placement post; a state this list does not know is shown as it came. */
export function BotAdStatus({ value }: { value: string }) {
  const { say, v2 } = useBotAdsText();
  const status = known[value as keyof typeof known];
  if (!v2 || !status) return <StatusPill value={status ? say(status[0]) : value} />;
  return <StatusPillV2 value={say(status[0])} tone={status[1]} />;
}
