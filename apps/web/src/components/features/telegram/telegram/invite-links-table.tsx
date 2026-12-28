"use client";

import { InviteLinkPreviewCard } from "@/components/features/telegram/telegram/invite-link-preview-card";
import type { TelegramInviteLink } from "@/lib/api";
import { useUiText } from "@/i18n/ui-text";

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/30 p-3 text-sm text-slate-400">
      {text}
    </div>
  );
}

export function InviteLinksTable({ links }: { links: TelegramInviteLink[] }) {
  const tx = useUiText();
  const visibleLinks = links.filter((link) => {
    const totalAttributed =
      Number(link.joinedCount || 0) + Number(link.requestedCount || 0);
    return link.name !== "Imported MTProto link" || totalAttributed > 0 || link.joinedObserved === false || link.requestedObserved === false;
  });

  if (!visibleLinks.length) return <EmptyState text={tx("No invite links yet.")} />;

  return (
    <>
      <div className="space-y-2">
        {visibleLinks.map((link) => (
          <InviteLinkPreviewCard
            key={link.id}
            link={link}
          />
        ))}
      </div>
    </>
  );
}
