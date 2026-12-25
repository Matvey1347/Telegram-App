"use client";

import {
  ArrowRightLeft,
  Bot,
  Folder,
  Globe,
  Handshake,
  Mail,
  Star,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { TelegramInviteLink } from "@/lib/api";
import { useWindowText } from "./use-window-text";

type LinkPresentation = Pick<TelegramInviteLink, "name"> &
  Partial<
    Pick<
      TelegramInviteLink,
      | "isPublicForChannel"
      | "isDefaultForChannel"
      | "isDefaultForBot"
      | "isDefaultForBroadcast"
      | "isDefaultForAudienceTransfer"
      | "isDefaultForFolders"
      | "isDefaultForMutualPromotion"
    >
  >;

const purposes = [
  { key: "isPublicForChannel", label: "channelWindows.usePublic", Icon: Globe },
  { key: "isDefaultForChannel", label: "channelWindows.useDefault", Icon: Star },
  { key: "isDefaultForMutualPromotion", label: "channelWindows.useVp", Icon: Handshake },
  { key: "isDefaultForFolders", label: "channelWindows.kindFolders", Icon: Folder },
  { key: "isDefaultForBroadcast", label: "channelWindows.useNewsletter", Icon: Mail },
  {
    key: "isDefaultForAudienceTransfer",
    label: "channelWindows.useTransfer",
    Icon: ArrowRightLeft,
  },
  { key: "isDefaultForBot", label: "channelWindows.kindBot", Icon: Bot },
] as const;

const purposeByTrackingKind = {
  MAIN: purposes[1],
  PUBLIC: purposes[0],
  VP: purposes[2],
  BOT: purposes[6],
  TRANSFER: purposes[5],
  NEWSLETTER: purposes[4],
  FOLDERS: purposes[3],
} as const;

function InviteLinkPurposeBadge({
  label: labelKey,
  Icon,
}: {
  label: (typeof purposes)[number]["label"];
  Icon: LucideIcon;
}) {
  const label = useWindowText().say(labelKey);
  return (
    <span
      title={label}
      aria-label={label}
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-800/70 bg-sky-950/50 px-1.5 py-0.5 text-[11px] font-medium text-sky-300"
    >
      <Icon size={12} aria-hidden="true" />
      <span className="hidden sm:inline">{label}</span>
    </span>
  );
}

/** The campaign form uses the same visual vocabulary as channel settings. */
export function SystemLinkKindBadge({ kind }: { kind: string }) {
  const purpose = purposeByTrackingKind[kind as keyof typeof purposeByTrackingKind];
  if (!purpose) return <span>{kind}</span>;
  const { key: _key, ...badge } = purpose;
  return <InviteLinkPurposeBadge {...badge} />;
}

export function TelegramInviteLinkOptionLabel({
  link,
}: {
  link: LinkPresentation;
}) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 align-middle">
      <span className="min-w-0 truncate">{link.name}</span>
      {purposes
        .filter(({ key }) => link[key])
        .map(({ key, ...purpose }) => (
          <InviteLinkPurposeBadge key={key} {...purpose} />
        ))}
    </span>
  );
}
