import type { ComponentProps } from "react";
import { Table } from "@/components/ui/primitives";
import { IconAvatar } from "@/components/icons/icon-avatar";
import type { AdCampaign } from "@/lib/api";

export function CampaignListTable(props: Pick<ComponentProps<typeof Table>, "children" | "tableClassName">) {
  return <Table {...props} className="mb-5 rounded-lg border border-neutral-800" />;
}

export function campaignTableRowClass(index: number) {
  return `align-top text-slate-200 transition-colors hover:bg-neutral-900 ${index % 2 ? "bg-neutral-950" : "bg-black"}`;
}

export function CampaignChannelAvatar({ campaign, size }: {
  campaign: AdCampaign;
  size: "sm" | "md";
}) {
  const channel = campaign.telegramChannel;
  const photo = channel?.photoUrl
    ? { type: "image" as const, id: channel.id, name: channel.title, url: channel.photoUrl }
    : null;
  return <IconAvatar
    icon={channel?.presentationIconPresentation ?? photo}
    label={channel?.title || campaign.title}
    size={size}
    decorative
    bordered={false}
    className="!rounded-full"
  />;
}

const INTERACTIVE_SELECTOR =
  "a,button,input,select,textarea,label,[role='button'],[role='menu'],[role='menuitem']";

export function isInteractiveClickTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest(INTERACTIVE_SELECTOR));
}
