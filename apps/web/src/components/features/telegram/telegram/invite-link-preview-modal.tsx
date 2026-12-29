"use client";

import { useQuery } from "@tanstack/react-query";
import { Modal } from "@/components/ui/primitives";
import {
  getTelegramChannelInviteLinkHistory,
  type TelegramInviteLink,
} from "@/lib/api";
import { InviteLinkPreviewCard } from "@/components/features/telegram/telegram/invite-link-preview-card";
import { InviteLinkHistoryPanel } from "@/components/features/telegram/telegram/invite-link-history-panel";
import { useUiText } from "@/i18n/ui-text";

export function InviteLinkPreviewModal({
  inviteLink,
  onClose,
}: {
  inviteLink: TelegramInviteLink | null;
  onClose: () => void;
}) {
  const tx = useUiText();
  const embeddedHistory = inviteLink?.history ?? null;
  const historyQuery = useQuery({
    queryKey: ["invite-link-history", inviteLink?.telegramChannelId, inviteLink?.id],
    queryFn: () =>
      getTelegramChannelInviteLinkHistory(
        inviteLink!.telegramChannelId,
        inviteLink!.id,
      ),
    enabled:
      !embeddedHistory &&
      Boolean(inviteLink?.telegramChannelId && inviteLink?.id),
  });
  const resolvedHistory = embeddedHistory ?? historyQuery.data ?? null;
  const isLoadingHistory = !embeddedHistory && historyQuery.isLoading;

  return (
    <Modal
      open={Boolean(inviteLink)}
      onClose={onClose}
      title={inviteLink?.name || tx("Invite link preview")}
      size="xl"
    >
      {inviteLink ? (
        <div className="space-y-4">
          <InviteLinkPreviewCard
            link={inviteLink}
            history={resolvedHistory}
            className="border-slate-700"
          />
          {isLoadingHistory ? (
            <div className="rounded-lg border border-slate-800 bg-slate-900/20 p-4 text-sm text-slate-400">
              {tx("Loading invite-link history...")}
            </div>
          ) : null}
          {!isLoadingHistory ? (
            <InviteLinkHistoryPanel
              title={tx("Invite link trend")}
              subtitle={tx("Joined and pending requests saved after each sync.")}
              points={resolvedHistory?.points || []}
              summary={resolvedHistory?.summary || null}
            />
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
