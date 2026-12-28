"use client";

import { Bot, ChevronDown, Pencil, Send, Trash2, UsersRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { Button } from "@/components/ui/primitives";
import { MutualPromotionPostComposer } from "./mutual-promotion/mutual-promotion-post-composer";
import { useUiText } from "@/i18n/ui-text";

type FlowStatus = "idle" | "working" | "waiting" | "done";

export function CrossPromotionPublicationPostEditor({
  title,
  hideHeading = false,
  directMutual,
  post,
  publishingChannel,
  botConnected,
  importStatus,
  sendStatus,
  dots = 1,
  onImport,
  onSend,
  onUseSelectedPromo,
  onChange,
  onClear,
  publishedMediaCount,
  revealToken = 0,
  error,
}: {
  title?: string;
  hideHeading?: boolean;
  directMutual: boolean;
  post: TelegramSystemBotPostDraft;
  publishingChannel?: TelegramChannel;
  botConnected: boolean;
  importStatus: FlowStatus;
  sendStatus: FlowStatus;
  dots?: number;
  onImport: () => void;
  onSend: () => void;
  onUseSelectedPromo: () => void;
  onChange: (post: TelegramSystemBotPostDraft) => void;
  onClear?: () => void;
  publishedMediaCount?: number;
  /** Changes on every failed submit: opens the editor and scrolls it into view. */
  revealToken?: number;
  error?: string;
}) {
  const tx = useUiText();
  const hasPost = Boolean(
    post.text.trim() || post.imageUrls.length || post.mediaItems?.length,
  );
  const [opened, setOpened] = useState(!directMutual);
  const [manuallyCollapsed, setManuallyCollapsed] = useState(false);
  const expanded = !directMutual || (!manuallyCollapsed && (opened || hasPost));

  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!revealToken || !error) return;
    setManuallyCollapsed(false);
    setOpened(true);
    sectionRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    // Only a new failed submit should reopen the editor, not later error changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealToken]);

  return (
    <section
      ref={sectionRef}
      className={`border-y py-3 sm:rounded-xl sm:border sm:p-3 ${error ? "border-red-500/70" : "border-neutral-800"}`}
    >
      <div
        className={`${expanded ? "mb-3" : ""} relative flex flex-wrap items-center justify-between gap-2 pr-10`}
      >
        {!hideHeading ? (
          <div>
            <h3 className="font-semibold text-white">
              {title ?? (directMutual
                ? tx("Partner post I publish")
                : tx("Post published in my channels"))}
            </h3>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {directMutual ? (
            <>
              <Button
                type="button"
                onClick={() => {
                  setManuallyCollapsed(false);
                  setOpened(true);
                }}
              >
                <Pencil size={15} /> {hasPost ? tx("Edit post") : tx("Write manually")}
              </Button>
              {onClear && hasPost ? (
                <Button type="button" variant="danger" onClick={onClear}>
                  <Trash2 size={15} /> {tx("Clear post")}
                </Button>
              ) : null}
              <Button
                type="button"
                disabled={
                  !botConnected ||
                  importStatus === "working" ||
                  importStatus === "waiting"
                }
                onClick={() => {
                  setManuallyCollapsed(false);
                  setOpened(true);
                  onImport();
                }}
              >
                <Bot size={15} />{" "}
                {importStatus === "working"
                  ? tx("Loading{dots}", { dots: ".".repeat(dots) })
                  : importStatus === "waiting"
                    ? tx("Waiting for bot{dots}", { dots: ".".repeat(dots) })
                    : importStatus === "done"
                      ? tx("✅ Imported from bot")
                      : tx("Import through bot")}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                disabled={
                  !botConnected ||
                  importStatus === "working" ||
                  importStatus === "waiting"
                }
                onClick={onImport}
              >
                <Bot size={15} />{" "}
                {importStatus === "working"
                  ? tx("Loading{dots}", { dots: ".".repeat(dots) })
                  : importStatus === "waiting"
                    ? tx("Waiting for bot{dots}", { dots: ".".repeat(dots) })
                    : importStatus === "done"
                      ? tx("✅ Imported from bot")
                      : tx("Import through bot")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={onUseSelectedPromo}
              >
                <UsersRound size={15} /> {tx("Use selected promo")}
              </Button>
            </>
          )}
          {expanded ? (
            <Button
              type="button"
              variant="secondary"
              disabled={!botConnected || sendStatus === "working" || !hasPost}
              onClick={onSend}
            >
              <Send size={15} />{" "}
              {sendStatus === "working"
                ? tx("Sending…")
                : sendStatus === "done"
                  ? tx("✅ Sent to bot")
                  : tx("Send preview to bot")}
            </Button>
          ) : null}
        </div>
        {directMutual ? (
          <button
            type="button"
            aria-label={
              expanded ? tx("Collapse partner post editor") : tx("Expand partner post editor")
            }
            className="absolute right-0 top-0 rounded-md p-2 text-neutral-400 hover:bg-neutral-800 hover:text-white"
            onClick={() => setManuallyCollapsed((current) => !current)}
          >
            <ChevronDown
              size={17}
              className={expanded ? "rotate-180" : ""}
            />
          </button>
        ) : null}
      </div>
      {expanded ? (
        <MutualPromotionPostComposer
          draft={post}
          channelTitle={publishingChannel?.title ?? tx("Publishing channel")}
          channelPhotoUrl={publishingChannel?.photoUrl}
          channelId={publishingChannel?.id}
          mediaMaxItems={publishedMediaCount}
          mediaNotice={
            publishedMediaCount === undefined
              ? undefined
              : tx("Replace existing photos only. Keep the same number of photos; video and GIF media cannot be changed after sending or scheduling.")
          }
          onChange={onChange}
        />
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {error}
        </p>
      ) : null}
    </section>
  );
}
