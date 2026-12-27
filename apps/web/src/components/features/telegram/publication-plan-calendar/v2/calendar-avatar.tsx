import { initials } from "@/lib/initials";
import { TelegramEntityAvatar } from "../../telegram/telegram-entity-avatar";
import type { Channel } from "./calendar-data";
import s from "./calendar-views.module.css";

export function Avatar({ channel, kind = "channel" }: { channel: Channel; kind?: "channel" | "person" }) {
  // Same colour for a channel on every screen of the new design.
  let hue = 0;
  for (const char of channel.title) hue = (hue*31 + char.charCodeAt(0)) % 360;
  return <span className={s.avatar}><TelegramEntityAvatar kind={kind} imageUrl={channel.photoUrl} alt="" size="md"
    fallback={<span className={s.letter} style={{background:`hsl(${hue} 45% 32%)`}}>{initials(channel.title)}</span>} /></span>;
}
