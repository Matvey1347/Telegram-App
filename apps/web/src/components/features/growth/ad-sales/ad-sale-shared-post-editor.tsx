"use client";

import { useState } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import { TelegramPostDraftEditor } from "@/components/features/telegram/telegram/telegram-post-draft-editor";
import { postEditorCopy } from "@/components/features/telegram/telegram/telegram-post-editor-copy";
import { useDealText } from "../use-deal-text";
import {
  type PlacementManagedPostDraft,
} from "./placement-post/placement-post-composer";
import { hasPlacementPostContent } from "./placement-post/placement-post-content";

export function AdSaleSharedPostEditor({
  sale,
  channelTitle,
  channelPhotoUrl,
  onSave,
  onRecreateViaBot,
}: {
  sale: TelegramAdSale;
  channelTitle: string;
  channelPhotoUrl?: string | null;
  onSave: (draft: PlacementManagedPostDraft) => Promise<void>;
  onRecreateViaBot?: () => Promise<void>;
}) {
  const { t } = useDealText();
  const source = sale.placements.find(
    (placement) => placement.managedPost,
  )?.managedPost;
  const hasMtprotoPost = sale.placements.some(
    (placement) => placement.managedPost?.sourceType === "MTPROTO",
  );
  const [draft, setDraft] = useState<PlacementManagedPostDraft>(() => ({
    title: source?.title ?? t("dealCard.post.title"),
    text: source?.text ?? "",
    imageUrls: source?.imageUrls ?? [],
    mediaItems: source?.mediaItems,
    buttonRows: source?.buttonRows ?? [],
  }));
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [recreating, setRecreating] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave(draft);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("dealCard.shared.saveError"),
      );
    } finally {
      setSaving(false);
    }
  };


  return (
    <div className="min-w-0 space-y-4">
      <div className="rounded-xl border border-blue-900/60 bg-blue-950/20 p-4">
        <h4 className="font-semibold text-white">{t("dealCard.shared.title")}</h4>
        <p className="mt-1 text-sm text-neutral-400">
          {t("dealCard.shared.hint", { count: sale.placements.length })}
        </p>
      </div>
      <Button type="button" variant="secondary" aria-expanded={editing} onClick={() => setEditing(!editing)}>
        {t(editing ? "dealCard.shared.editDone" : "dealCard.shared.edit")}
      </Button>
      <TelegramPostDraftEditor
        stacked
        channelTitle={channelTitle}
        channelPhotoUrl={channelPhotoUrl}
        draft={draft}
        titleField={editing ? "visible" : "hidden"}
        parts={{ text: editing, media: editing }}
        copy={postEditorCopy(t)}
        textPlaceholder={t("dealCard.post.textPlaceholder")}
        buttonEditing={hasMtprotoPost ? "disabled" : "enabled"}
        onChange={setDraft}
      />
      {hasMtprotoPost ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-800/60 bg-amber-950/20 px-3 py-2 text-sm text-amber-200">
          <span>
            {t("dealCard.shared.recreateHint")}
          </span>
          <Button
            variant="secondary"
            disabled={recreating || saving || !onRecreateViaBot}
            onClick={async () => {
              if (!onRecreateViaBot) return;
              setRecreating(true);
              setError("");
              try {
                await onRecreateViaBot();
              } catch (cause) {
                setError(
                  cause instanceof Error
                    ? cause.message
                    : t("dealCard.shared.recreateError"),
                );
              } finally {
                setRecreating(false);
              }
            }}
          >
            {recreating ? t("dealCard.shared.recreating") : t("dealCard.shared.recreate")}
          </Button>
        </div>
      ) : null}
      {error ? <p className="text-sm text-rose-300">{error}</p> : null}
      <div className="flex flex-col gap-2 border-t border-neutral-800 pt-4 sm:flex-row sm:justify-end">
        <SendPostButton connected draft={draft} className="w-full sm:w-auto" disabled={saving || !hasPlacementPostContent(draft)} />
        <Button
          onClick={() => void save()}
          loading={saving}
          disabled={!draft.title.trim()}
          className="w-full sm:w-auto"
        >
          {t("dealCard.shared.save")}
        </Button>
      </div>
    </div>
  );
}
