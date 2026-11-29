"use client";

import { useQuery } from "@tanstack/react-query";
import { Smile } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { IconPicker } from "@/components/icons/icon-picker";
import { telegramChannelsApi } from "@/lib/api";
import { workspaceKeys } from "@/lib/query-keys";
import { customEmojiToken } from "@/components/features/telegram/telegram/telegram-custom-emoji";
import { useCrmSalesCopy } from "./crm-sales-copy";

type EmojiChoice = { emoji: string; documentId?: string } | null;

export function CrmEmojiPicker({ onSelect, onOpenChange, onDismiss, reaction = false, autoOpen = false, disabled }: {
  onSelect: (value: EmojiChoice) => void;
  onOpenChange?: (open: boolean) => void;
  onDismiss?: () => void;
  reaction?: boolean;
  autoOpen?: boolean;
  disabled?: boolean;
}) {
  const t = useCrmSalesCopy();
  const label = t(reaction ? "crmThread.chooseReaction" : "crmThread.insertEmoji");
  return (
    <IconPicker bare iconOnly defaultOpen={reaction || autoOpen} disabled={disabled}
      allowImages={false} buttonLabel={label} onOpenChange={onOpenChange} onDismiss={onDismiss}
      triggerContent={<Smile size={18} />}
      className="h-10 w-10 shrink-0 rounded-full hover:bg-neutral-800"
      removeLabel={reaction ? t("crmThread.removeReaction") : null}
      onEmojiChange={(emoji) => onSelect(emoji ? { emoji } : null)}
      onChange={(_, icon) => {
        if (icon?.type === "unicode") onSelect({ emoji: icon.value, documentId: icon.telegramCustomEmojiId ?? undefined });
      }}
      extraTab={{ label: "Premium", render: (search, close) => <PremiumEmojiChoices
        search={search} disabled={disabled} onSelect={(value) => { close(); onSelect(value); }} /> }}
    />
  );
}

export function renderCrmEditorEmojiPicker({ onSelect, onClose }: { onSelect: (emoji: string) => void; onClose: () => void }) {
  return <CrmEmojiPicker autoOpen onDismiss={onClose} onSelect={(choice) => {
    if (choice) onSelect(choice.documentId ? customEmojiToken({ alt: choice.emoji, documentId: choice.documentId }) : choice.emoji);
  }} />;
}

function PremiumEmojiChoices({ search, disabled, onSelect }: {
  search: string;
  disabled?: boolean;
  onSelect: (value: NonNullable<EmojiChoice>) => void;
}) {
  const t = useCrmSalesCopy();
  const packs = useQuery({ queryKey: workspaceKeys.telegramCustomEmojiPacks(), queryFn: () => telegramChannelsApi.customEmojiPacks() });
  if (packs.isPending) return <p role="status" className="p-3 text-sm text-neutral-400">{t("crmThread.loadingPremium")}</p>;
  if (packs.isError) return <div role="alert" className="p-3 text-sm text-rose-300">
    {t("crmThread.premiumLoadFailed")} <button type="button" onClick={() => void packs.refetch()} className="text-blue-300 underline">{t("crmThread.retryHistory")}</button>
  </div>;
  const choices = packs.data.packs.map((pack) => ({ ...pack, emojis: pack.emojis.filter((emoji) => !search || emoji.alt.toLowerCase().includes(search)) }))
    .filter((pack) => pack.emojis.length);
  if (!choices.length) return <p className="p-3 text-sm text-neutral-400">{t("crmThread.emptyPremium")}</p>;
  return <div className="min-h-0 overflow-y-auto">
    {choices.map((pack) => <section key={pack.id}>
      <p className="px-1 py-2 text-xs text-neutral-400">{pack.title}</p>
      <div className="grid grid-cols-8 gap-1">{pack.emojis.map((emoji) => <button
        key={emoji.documentId} type="button" aria-label={emoji.alt || "Premium"} disabled={disabled}
        onClick={() => onSelect({ emoji: emoji.alt, documentId: emoji.documentId })}
        className="flex min-h-9 items-center justify-center rounded-md hover:bg-neutral-800 focus-visible:ring-2 focus-visible:ring-blue-500">
        <IconAvatar size="xs" bordered={false} className="!bg-transparent" icon={{ type: "unicode", value: emoji.alt, telegramCustomEmojiId: emoji.documentId,
          telegramCustomEmojiKind: emoji.kind, telegramCustomEmojiAssetUrl: emoji.assetUrl, telegramCustomEmojiRenderAssetUrl: emoji.renderAssetUrl }} />
      </button>)}</div>
    </section>)}
  </div>;
}
