"use client";

import { Ban, Bot, Clock, FileText, LoaderCircle, PencilLine, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { normalizeTelegramPostMediaItems, telegramPostPhotoUrls, type TelegramPostMediaItem, type TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { TelegramPostDraftEditor } from "@/components/features/telegram/telegram/telegram-post-draft-editor";
import { postEditorCopy } from "@/components/features/telegram/telegram/telegram-post-editor-copy";
import { Button } from "@/components/ui/v2/primitives";
import { StepChoice, StepHint } from "@/components/ui/v2/step-parts";
import { channelName } from "@/lib/channel-name";
import { useI18n } from "@/providers/i18n-provider";
import { CreativeSelect } from "./creative-select";
import { EMPTY_POST, hasPost, withPost, withSource, type PostSource, type PostValue } from "./post-value";
import type { PostChoiceBot } from "./use-post-choice-bot";

const ICONS = { bot: Bot, write: PencilLine, later: Clock, none: Ban, creative: Sparkles, published: FileText };
const mediaOf = ({ draft }: PostValue) => normalizeTelegramPostMediaItems(draft?.mediaItems, draft?.imageUrls ?? []);

/** Scrolls only the window's content: scrollIntoView would also move its frame and hide the header. */
function show(root: HTMLElement | null, part: "text" | "media") {
  const target = root?.querySelector(`[data-editor-part=${part}]`);
  let box = target?.parentElement;
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
  if (!target || !box) return;
  const at = target.getBoundingClientRect(), view = box.getBoundingClientRect();
  if (at.bottom > view.bottom) box.scrollTop += Math.min(at.bottom - view.bottom, at.top - view.top);
}

/**
 * Where the post of one row comes from, and the post itself: the same everywhere a post is asked for. It writes nothing
 * to the server. `onChange` takes a change of the value as it is then: an upload ends later, also after the row was closed.
 */
export function PostChoice({ owner, bot, sources, value, onChange, channel, workspaceId, creatives, published, hints, titles, preview, channelId, underPreview, below, onMediaUploading }: {
  owner: string; bot: PostChoiceBot;
  /** In the order they are shown; the ones that make no sense here are left out. */
  sources: readonly PostSource[];
  value: PostValue; onChange: (update: (current: PostValue) => PostValue) => void;
  channel: { title?: string | null; photoUrl?: string | null };
  /** Whose saved creatives are offered. */
  workspaceId?: string | null;
  /** A choice of creatives of its own instead of the workspace ones; it reports the chosen one itself. */
  creatives?: ReactNode;
  /** What to choose a post that has already gone out with; its window keeps the chosen one itself. */
  published?: ReactNode;
  /** The caption of a source, where the usual one does not say what happens here. */
  hints?: Partial<Record<PostSource, string>>;
  titles?: Partial<Record<PostSource, string>>;
  /** How the post looks where that differs from what is edited. */
  preview?: TelegramSystemBotPostDraft;
  /** The channel whose emoji the editor offers. */
  channelId?: string;
  underPreview?: ReactNode; below?: ReactNode;
  onMediaUploading?: (uploading: boolean) => void;
}) {
  const { t } = useI18n();
  const { source, draft } = value;
  const [editing, setEditing] = useState(false), [media, setMedia] = useState(false), [uploading, setUploading] = useState(false);
  const uploads = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  // A part opens under the preview, often below the edge of the window.
  useEffect(() => { if (editing) show(root.current, "text"); }, [editing]);
  useEffect(() => { if (media) show(root.current, "media"); }, [media]);
  const given = hasPost(draft), { state } = bot.status(owner);
  /** The user has answered here: a post still on its way from the bot must not replace the answer. */
  const answer = (update: (current: PostValue) => PostValue) => { bot.cancel(owner); onChange(update); };
  const changeMedia = (items: TelegramPostMediaItem[]) => {
    const before = JSON.stringify(mediaOf(value));
    const put = (current: PostValue) => current.source === source && current.creativeId === value.creativeId && JSON.stringify(mediaOf(current)) === before
      ? withPost(current, { ...current.draft ?? EMPTY_POST, mediaItems: items, imageUrls: telegramPostPhotoUrls(items) }) : current;
    if (uploads.current) onChange(put); else answer(put);
  };
  const upload = (active: boolean) => {
    uploads.current = active; setUploading(active);
    onMediaUploading?.(active);
    if (active) bot.cancel(owner);
  };
  const text = source === "write" || editing;
  return <div ref={root} className="min-w-0">
    <StepChoice label={t("postChoice.from")} value={source} onChange={next => { if (next !== source) { setEditing(false); setMedia(false); answer(current => withSource(current, next)); } }}
      options={sources.map(item => ({ value: item, title: titles?.[item] ?? t(`postChoice.${item}`), caption: hints?.[item] ?? t(`postChoice.${item}Hint`), Icon: ICONS[item],
        tone: item === "later" || item === "none" ? "plain" as const : "sky" as const }))} />
    {source === "creative" && <div className="pt-3">{creatives ?? <CreativeSelect workspaceId={workspaceId} value={value.creativeId}
      onChoose={(creativeId, post) => answer(current => withPost({ ...current, creativeId }, post))} />}</div>}
    {source === "published" && <div className="pt-3">{published}</div>}
    {source === "bot" && <BotState bot={bot} owner={owner} given={given} />}
    {source !== "later" && source !== "none" && (given || text) && <div className="pt-3">
      <TelegramPostDraftEditor stacked titleField="hidden" draft={draft ?? EMPTY_POST} channelTitle={channelName(channel.title)} channelPhotoUrl={channel.photoUrl}
        copy={postEditorCopy(t)} textPlaceholder={t("postChoice.text")} parts={{ text, media }} previewFooter={underPreview} previewDraft={preview} channelId={channelId}
        previewSide={<>
          {source === "bot" && bot.connected && state !== "waiting" && <Button variant="secondary" loading={state === "starting"} disabled={uploading} onClick={() => void bot.take(owner)}>
            {state !== "starting" && <Bot size={18} aria-hidden />}{t("postChoice.botAnother")}</Button>}
          {source !== "write" && <Button variant="secondary" aria-expanded={editing} onClick={() => setEditing(!editing)}>{t(editing ? "postChoice.editDone" : "postChoice.edit")}</Button>}
          <Button variant="secondary" aria-expanded={media} onClick={() => setMedia(!media)}>{t(media ? "postChoice.mediaDone" : "postChoice.media")}</Button>
        </>}
        onMediaChange={changeMedia} onMediaUploading={upload}
        onChange={next => answer(current => withPost(current, { ...next, mediaItems: current.draft?.mediaItems, imageUrls: current.draft?.imageUrls ?? [] }))} />
    </div>}
    {given && below}
  </div>;
}

/** Asking the bot for the post, and what became of it. */
function BotState({ bot, owner, given }: { bot: PostChoiceBot; owner: string; given: boolean }) {
  const { t } = useI18n(), { state, failed, notListening } = bot.status(owner), { username } = bot;
  const link = username && `https://t.me/${encodeURIComponent(username)}`;
  if (bot.connected === null) return null;
  if (!bot.connected) return <div className="pt-3">
    <StepHint>{t("postChoice.botNotConnected")}</StepHint>
    {link && <a href={`${link}?start=connect`} target="_blank" rel="noreferrer" className="nx-btn mt-2 w-full" data-variant="secondary">{t("postChoice.connectBot")}</a>}
  </div>;
  return <div className="pt-3 empty:hidden">
    {state === "waiting" && <>
      <p role="status" className="mb-2 flex items-center gap-2 text-[15px]"><LoaderCircle size={18} aria-hidden className="shrink-0 animate-spin" />
        {t("postChoice.botWaiting", { bot: username ? `@${username}` : t("postChoice.systemBot") })}</p>
      <div className="flex gap-2 [&>*]:flex-1">
        {link && <a href={link} target="_blank" rel="noreferrer" className="nx-btn" data-variant="secondary">{t("postChoice.openBot")}</a>}
        <Button variant="secondary" onClick={() => bot.cancel(owner)}>{t("postChoice.botStop")}</Button>
      </div>
    </>}
    {state !== "waiting" && !given && <Button className="w-full" loading={state === "starting"} onClick={() => void bot.take(owner)}>{t("postChoice.botGet")}</Button>}
    {failed && <p role="alert" className="mt-2 text-sm text-rose-300">{t(notListening ? "postChoice.botNotListening" : "postChoice.botError")}</p>}
  </div>;
}
