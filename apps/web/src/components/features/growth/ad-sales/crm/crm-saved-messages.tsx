"use client";

import { Suspense, useState } from "react";
import dynamic from "next/dynamic";
import { MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { useTelegramChannelsWorkspaceReads } from "@/components/features/telegram/telegram/use-telegram-channels-workspace-reads";
import { useUiText } from "@/i18n/ui-text";


const TemplatesModal = dynamic(() =>
  import("@/components/features/telegram/telegram/telegram-channel-message-templates-modal")
    .then(({ TelegramChannelMessageTemplatesModal }) => TelegramChannelMessageTemplatesModal),
);

function SavedMessagesModal({ onClose }: { onClose: () => void }) {
  const { channels, networks } = useTelegramChannelsWorkspaceReads({
    tab: "channels",
    lifecycleTab: "active",
    networkFormOpen: false,
    editingNetwork: null,
    messageTemplatesOpen: true,
    exportOpen: false,
  });

  return <TemplatesModal channels={channels ?? []} networks={networks} onClose={onClose} />;
}

export function CrmSavedMessages({ className = "!size-8 !min-h-0 !p-0" }: { className?: string }) {
  const tx = useUiText();
  const [open, setOpen] = useState(false);

  return <>
    <Button variant="primary" className={className} aria-label={tx("Saved messages")} title={tx("Saved messages")} onClick={() => setOpen(true)}>
      <MessagesSquare size={16} aria-hidden />
    </Button>
    {open && <Suspense fallback={null}><SavedMessagesModal onClose={() => setOpen(false)} /></Suspense>}
  </>;
}
