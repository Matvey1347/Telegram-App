"use client";

import { useState } from "react";
import { Link2 } from "lucide-react";
import { Button, Modal } from "@/components/ui/primitives";
import { TelegramInviteLinkCreateInline } from "@/components/features/telegram/telegram/telegram-invite-link-create-inline";
import type { CrossPromotionTargetInput } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { estimatedPlacementViews, placementLinkName } from "./placement-link-name";

export function promotionChannelViews(channel: TelegramChannel) {
  return channel.preview?.audience.avgViewsAdjusted ?? channel.preview?.adAnalysis?.metrics?.avgViews ?? null;
}

export function OwnPromotionInviteLinks({
  value,
  publishers,
  placementDateFor,
  promoCount = 1,
  exits = 1,
  onChange,
}: {
  value: CrossPromotionTargetInput;
  publishers: TelegramChannel[];
  placementDateFor: (channelId: string) => string;
  promoCount?: number;
  exits?: number;
  onChange: (value: CrossPromotionTargetInput) => void;
}) {
  const [publisher, setPublisher] = useState<TelegramChannel | null>(null);
  const [creating, setCreating] = useState(false);
  const links = value.publisherInviteLinks ?? {};
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-neutral-200">Unique links by publishing channel</p>
      <div className="flex flex-wrap items-center gap-2">
        {publishers.map((channel) => (
          <div key={channel.id} className="flex items-center gap-1">
            {links[channel.id] ? (
              <>
                <a className="break-all text-sm text-blue-300" href={links[channel.id].url} target="_blank" rel="noreferrer">{channel.title}</a>
                <Button type="button" variant="secondary" aria-label={`Use shared link for ${channel.title}`} onClick={() => {
                  const next = { ...links };
                  delete next[channel.id];
                  onChange({ ...value, publisherInviteLinks: next });
                }}>Use shared link</Button>
              </>
            ) : (
              <Button type="button" variant="secondary" onClick={() => setPublisher(channel)}>
                <Link2 size={14} aria-hidden /> {channel.title}
              </Button>
            )}
          </div>
        ))}
      </div>
      <Modal open={Boolean(publisher)} size="sm" title="Create channel tracking link" loading={creating} onClose={() => setPublisher(null)}>
        {publisher && (
          <TelegramInviteLinkCreateInline
            key={publisher.id}
            onPendingChange={setCreating}
            channelId={value.telegramChannelId}
            initialTitle={placementLinkName({ date: placementDateFor(publisher.id), partner: publisher.title, views: estimatedPlacementViews(promotionChannelViews(publisher), promoCount, exits) })}
            open
            onOpenChange={(open) => { if (!open) setPublisher(null); }}
            onCreated={(link) => onChange({
              ...value,
              publisherInviteLinks: { ...links, [publisher.id]: { id: link.id, url: link.url } },
            })}
          />
        )}
      </Modal>
    </div>
  );
}
