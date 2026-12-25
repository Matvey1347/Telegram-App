import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { StepAvatar } from "@/components/ui/v2/step-parts";
import type { ResolvedEmoji } from "@/lib/api";
import { channelName } from "@/lib/channel-name";

/** One value of a review card with its picture. Blocks, not spans: the card styles its spans as caption and value. */
export function SummaryValue({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return <div className="flex items-center justify-end gap-2">{icon}<div className="min-w-0 wrap-anywhere">{children}</div></div>;
}

export function SummaryIcon({ Icon }: { Icon: LucideIcon }) {
  return <Icon size={16} aria-hidden className="shrink-0 text-neutral-500" />;
}

const small = "flex shrink-0 [&>span>div]:!size-6 [&_span]:!text-[10px]";

/** The photo of a client, a seller or a channel, or the initials without one. */
export function SummaryAvatar({ name, url, channel }: { name: string; url?: string | null; channel?: boolean }) {
  return <div aria-hidden className={small}><StepAvatar size="sm" name={name} url={url} channel={channel} /></div>;
}

/** An emoji or a picture somebody chose: of an account, a network, a member or an origin. */
export function SummaryEmoji({ icon, name }: { icon: ResolvedEmoji; name: string }) {
  return <IconAvatar icon={icon} label={name} size="xs" bordered={false} decorative className="shrink-0 !rounded-full !bg-transparent" />;
}

const SHOWN = 3;

/** The chosen channels, laid over one another. */
export function SummaryChannels({ channels }: { channels: { id: string; title: string; photoUrl?: string | null }[] }) {
  return <div className="flex shrink-0 -space-x-2">
    {channels.slice(0, SHOWN).map(channel => <SummaryAvatar key={channel.id} channel name={channelName(channel.title)} url={channel.photoUrl} />)}
  </div>;
}
