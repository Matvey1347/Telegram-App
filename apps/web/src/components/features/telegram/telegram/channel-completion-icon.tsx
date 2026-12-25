import { Circle, CircleCheck, CircleDotDashed } from "lucide-react";
import type { ChannelSettingsCompletionStatus } from "./channel-settings-completion";

/** `inherit`: on a coloured tab the icon takes the colour of its text, otherwise green disappears on green. */
export function ChannelCompletionIcon({ status, inherit = false }: { status: ChannelSettingsCompletionStatus; inherit?: boolean }) {
  if (status === "complete") return <CircleCheck size={15} className={inherit ? "" : "text-emerald-400"} aria-hidden="true" />;
  if (status === "partial") return <CircleDotDashed size={15} className={inherit ? "" : "text-amber-300"} aria-hidden="true" />;
  return <Circle size={15} className={inherit ? "" : "text-neutral-600"} aria-hidden="true" />;
}
