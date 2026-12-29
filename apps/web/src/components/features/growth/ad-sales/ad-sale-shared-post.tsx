"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import type { TelegramChannel } from "@/lib/api";
import { Button } from "@/components/ui/primitives";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import type { SalePlacementDraft } from "./ad-sale-types";
import { PlacementPostComposer } from "./placement-post/placement-post-composer";
import type { PlacementManagedPostDraft } from "./placement-post/placement-post-composer";
import { systemBotConnectUrl, useAdSaleSharedPost } from "./use-ad-sale-shared-post";
import { AdSalePostLinkReplacer } from "./ad-sale-post-link-replacer";
import { useUiText } from "@/i18n/ui-text";

export function AdSaleSharedPost({
  placements,
  channels,
  mode,
  systemBotConnected,
  systemBotUsername,
  workspaceId,
  setPlacements,
  onConfigureSeparatePosts,
}: {
  placements: SalePlacementDraft[];
  channels: TelegramChannel[];
  mode: "shared" | "individual";
  systemBotConnected?: boolean;
  systemBotUsername?: string | null;
  workspaceId?: string | null;
  setPlacements: Dispatch<SetStateAction<SalePlacementDraft[]>>;
  onConfigureSeparatePosts?: () => void;
}) {
  const tx = useUiText();
  const [expanded, setExpanded] = useState(false);
  const first = placements[0];
  const channel = channels.find((item) => item.id === first?.channelId);
  const allFuture = placements.every(
    (placement) =>
      placement.date >= channelLocalDateKey(new Date(), placement.timezone),
  );
  const { draft, draftHasContent, updateSharedDraft, botFlow } = useAdSaleSharedPost({
    placements, setPlacements, workspaceId, systemBotUsername, onImported: () => setExpanded(true),
  });
  const isSinglePlacement = placements.length === 1;
  const connectUrl = systemBotConnectUrl(systemBotUsername);
  return (
    <section className="rounded-xl border border-blue-900/70 bg-blue-950/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-white">{mode === "shared" ? tx("Shared post") : tx("Separate posts")}</p>
          <p className="text-xs text-neutral-400">
            {isSinglePlacement
              ? tx("Create or import the post that will be published in this channel.")
              : mode === "shared"
                ? tx("One shared post is used for every channel; each copy can be edited later.")
                : tx("Configure every channel separately.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mode === "shared" && systemBotConnected === true ? (
            draftHasContent && draft ? (
              <Button
                type="button"
                variant="secondary"
                className="h-8 px-3 text-xs"
                disabled={botFlow.sendStatus === "working"}
                aria-label={
                  botFlow.sendStatus === "working"
                    ? tx("Sending post to bot")
                    : botFlow.sendStatus === "done"
                      ? tx("Current post sent to bot")
                      : tx("Send current post to bot")
                }
                onClick={() => void botFlow.send()}
              >
                {botFlow.sendStatus === "working"
                  ? tx("Sending...")
                  : botFlow.sendStatus === "done"
                    ? tx("✅ Sent to bot")
                    : tx("Send current post to bot")}
              </Button>
            ) : null
          ) : null}
          {mode === "shared" ? (
            <Button
              type="button"
              className="h-8 px-3 text-xs"
              onClick={() => setExpanded((value) => !value)}
            >
              {draftHasContent ? tx("✅ Edit shared post") : tx("Create shared post")}
            </Button>
          ) : null}
          {mode === "individual" ? (
            <a
              href="#ad-sale-placements"
              onClick={onConfigureSeparatePosts}
              className="inline-flex h-8 items-center rounded-lg border border-neutral-700 bg-neutral-900 px-3 text-xs font-medium text-blue-200 transition hover:border-blue-700 hover:bg-blue-950/40"
            >
              {tx("Configure posts per channel")}
            </a>
          ) : null}
          {mode === "shared" && systemBotConnected === true ? (
            <Button
              type="button"
              variant="secondary"
              className="h-8 px-3 text-xs"
              disabled={
                botFlow.importStatus === "working" ||
                botFlow.importStatus === "waiting"
              }
              aria-label={
                botFlow.importStatus === "working"
                  ? tx("Sending to bot")
                  : botFlow.importStatus === "waiting" ||
                      botFlow.importStatus === "done"
                    ? tx("Sent to bot")
                    : tx("Add new post from bot")
              }
              onClick={() => void botFlow.startImport()}
            >
              {botFlow.importStatus === "working" ? (
                <span className="inline-flex min-w-[4.5rem] items-center justify-center gap-1">
                  {tx("Sending")}{".".repeat(botFlow.dots)}
                </span>
              ) : botFlow.importStatus === "waiting" ? (
                <span className="text-blue-100">{tx("Waiting for bot…")}</span>
              ) : botFlow.importStatus === "done" ? (
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  {tx("✅ Added from bot")}
                </span>
              ) : (
                tx("Add new post from bot")
              )}
            </Button>
          ) : null}
          {mode === "shared" &&
          systemBotConnected !== true &&
          connectUrl ? (
            <a
              href={connectUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center rounded-lg border border-neutral-700 bg-neutral-900 px-3 text-xs font-medium text-neutral-100 transition hover:border-neutral-600 hover:bg-neutral-800"
            >
              {tx("Connect bot")}
            </a>
          ) : null}
        </div>
      </div>
      {botFlow.error ? (
        <p className="mt-2 text-xs text-rose-300">{botFlow.error}</p>
      ) : null}
      {mode === "shared" && expanded ? (
        <div className="mt-3">
          <PlacementPostComposer
            channelTitle={channel?.title ?? tx("Network")}
            channelPhotoUrl={channel?.photoUrl}
            draft={draft}
            existingPostId={null}
            publishedPosts={[]}
            postsLoading={false}
            canCreate={allFuture}
            autoCreate={allFuture && placements.length > 0}
            lockToDraft
            mediaFooter={
              draft ? (
                <AdSalePostLinkReplacer
                  draft={draft}
                  label={tx("Replace links for all channels")}
                  onReplace={(nextDraft) =>
                    updateSharedDraft(nextDraft as PlacementManagedPostDraft, true)
                  }
                />
              ) : null
            }
            onLoadPublishedPosts={() => undefined}
            onChange={({ draft: nextDraft }) => updateSharedDraft(nextDraft ?? null)}
          />
        </div>
      ) : null}
    </section>
  );
}
