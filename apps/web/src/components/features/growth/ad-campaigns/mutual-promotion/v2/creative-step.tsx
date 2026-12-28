"use client";

import { channelName } from "@/lib/channel-name";
import { Check, ChevronDown, ChevronRight, Clock, Eye, Link2, Pencil, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { CrossPromotionTargetInput, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { Promo, TelegramChannel } from "@/lib/api";
import { telegramPreviewPlainText } from "@/components/features/telegram/telegram/telegram-post-preview-markup";
import { Button } from "@/components/ui/v2/primitives";
import { hasCrossPromotionPostContent } from "../../cross-promotion-submit-validation";
import { PROMO_INVITE_LINK_TOKEN, renderSelectedPromoDraft } from "../../promo-invite-template";
import { LinkCreateDialog, LinkPickerDialog } from "./link-dialogs";
import { BotButton, PostEditorDialog, PostPreviewDialog, type WizardBot } from "./post-dialogs";
import type { TargetSource } from "./target-source";
import { Avatar, Fold, PickRow, RowIcon, useCopy } from "./wizard-parts";
import styles from "./creative-step.module.css";
import shared from "./promotion-wizard.module.css";

type Target = CrossPromotionTargetInput;
export type OwnPost = { on: boolean; post: TelegramSystemBotPostDraft; botTarget: string };

function PostCard({ name, text, image, on, onClick }: { name: string; text: string; image?: string | null; on: boolean; onClick: () => void }) {
  return <button type="button" role="radio" aria-checked={on} aria-label={name} className={styles.card} onClick={onClick}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {image && <img src={image} alt="" loading="lazy" />}
    <span className={styles.text}>{telegramPreviewPlainText(text)}</span>
    <span className={styles.mark}>{on && <Check size={16} />}</span>
  </button>;
}

export function CreativeStep({ targets, channels, publishers, sources, own, bot, onePost, linkTitle, onTarget, onPromo, onLater, onOwn, onOwnPost }: {
  targets: readonly Target[];
  channels: readonly TelegramChannel[];
  /** Own channels only: a separate link for every channel the post goes out in. */
  publishers: readonly TelegramChannel[];
  sources: Readonly<Record<string, TargetSource>>;
  own: OwnPost;
  bot: WizardBot;
  /** Own channels: one post advertises all targets, so only the first one picks it. */
  onePost: boolean;
  linkTitle: (publisherId?: string) => string;
  onTarget: (channelId: string, patch: Partial<Target>) => void;
  onPromo: (channelId: string, promoId: string) => void;
  onLater: (channelId: string) => void;
  onOwn: () => void;
  onOwnPost: (post: TelegramSystemBotPostDraft) => void;
}) {
  const { say } = useCopy();
  const [open, setOpen] = useState(targets[0]?.telegramChannelId ?? "");
  const [writing, setWriting] = useState(false);
  const [preview, setPreview] = useState<{ post: TelegramSystemBotPostDraft; channel: TelegramChannel } | null>(null);
  const [picking, setPicking] = useState("");
  const [creating, setCreating] = useState<{ channel: TelegramChannel; key: string }[]>([]);
  const folded = targets.length > 2;
  const channelOf = (id: string) => channels.find((channel) => channel.id === id);
  const ownReady = own.on && hasCrossPromotionPostContent(own.post);
  const promoText = (promo: Promo, url = "") => (promo.text ?? promo.previewText ?? "").replaceAll(PROMO_INVITE_LINK_TOKEN, url);
  const postName = (target: Target) => own.on ? ownReady ? say("Свой пост", "Own post") : ""
    : sources[target.telegramChannelId]?.promos?.find((promo) => promo.id === target.promoId)?.title ?? "";
  const picked = channelOf(picking);
  /** Separate links in use. Once every channel has one, the shared link is not sent at all. */
  const separate = (target: Target) => publishers.flatMap(({ id }) => target.publisherInviteLinks?.[id] ?? []);
  const sharedUnused = (target: Target) => publishers.length > 0 && separate(target).length === publishers.length;

  const cards = (target: Target, channel: TelegramChannel) => {
    const source = sources[channel.id], url = sharedUnused(target) ? separate(target)[0].url : source?.link?.url;
    const full = own.on ? ownReady ? own.post : undefined : source?.promo && renderSelectedPromoDraft(source.promo, url ?? "");
    return <>
      <div role="radiogroup" aria-label={`${say("Пост для", "Post for")} «${channel.title}»`} className={styles.cards}>
        {source?.promos?.map((promo) => <PostCard key={promo.id} name={promo.title} text={promoText(promo, url)}
          image={promo.previewImageUrl ?? promo.imageUrls?.[0]} on={!own.on && target.promoId === promo.id} onClick={() => onPromo(channel.id, promo.id)} />)}
        {ownReady && <PostCard name={say("Свой пост", "Own post")} text={own.post.text} image={own.post.imageUrls[0]} on onClick={() => setWriting(true)} />}
        <div className={styles.add}>
          <b>{source?.loading ? say("Загружаю посты…", "Loading posts…") : source?.promos?.length ? say("Другой пост", "Another post") : say("Готового поста ещё нет", "No ready post yet")}</b>
          <BotButton bot={bot} target={own.botTarget} />
          <Button variant="secondary" onClick={() => { onOwn(); setWriting(true); }}><Pencil size={18} aria-hidden />
            {ownReady ? say("Изменить свой", "Edit own") : say("Написать", "Write")}</Button>
          <Button variant="secondary" aria-pressed={!own.on && target.promoId === null} onClick={() => onLater(channel.id)}>
            <Clock size={18} aria-hidden />{say("Решу позже", "Decide later")}</Button>
        </div>
      </div>
      {full && <button type="button" className={shared.link} onClick={() => setPreview({ post: full, channel })}>
        <Eye size={18} aria-hidden className="mr-1.5 inline" />{say("Посмотреть целиком", "See the whole post")}</button>}
      {own.on && targets.length > 1 && !onePost && <p className={shared.hint}>{say("Свой пост один на все каналы.", "Your own post is shared by all channels.")}</p>}
    </>;
  };

  const link = (target: Target, channel: TelegramChannel) => {
    const source = sources[channel.id], chosen = source?.link;
    return <div className={shared.group}>
      <PickRow left={<RowIcon tone="bg-blue-950 text-blue-300"><Link2 size={20} /></RowIcon>}
        title={chosen?.name || (target.inviteLinkId ? "…" : say("Выбрать ссылку", "Choose a link"))}
        caption={sharedUnused(target) ? say("не используется: у каналов свои ссылки", "not used: the channels have separate links") : chosen?.url ?? say("без неё не посчитать, кто пришёл", "without it arrivals cannot be counted")}
        right={<span className="text-sm text-blue-300">{chosen ? say("Сменить", "Change") : ""}</span>} onClick={() => setPicking(channel.id)} />
      {targets.length === 1 && <PickRow left={<RowIcon tone="bg-neutral-800"><Plus size={20} /></RowIcon>} title={say("Создать новую ссылку", "Create a new link")}
        caption={say("аккаунт, заявки, срок, лимит", "account, requests, term, limit")} right={<ChevronRight size={18} />}
        onClick={() => setCreating([{ channel, key: `${channel.id}|` }])} />}
      {(publishers.length > 1 || separate(target).length > 0) && <Fold open={separate(target).length > 0} title={say("Своя ссылка для каждого канала", "A separate link per channel")}>
        {publishers.map((publisher) => {
          const unique = target.publisherInviteLinks?.[publisher.id];
          return <PickRow key={publisher.id} title={channelName(publisher.title)} caption={unique?.url ?? say("общая ссылка", "shared link")}
            right={<span className="text-sm text-blue-300">{unique ? say("Убрать", "Remove") : say("Создать", "Create")}</span>}
            onClick={() => {
              if (!unique) return setCreating([{ channel, key: `${channel.id}|${publisher.id}` }]);
              onTarget(channel.id, { publisherInviteLinks: Object.fromEntries(Object.entries(target.publisherInviteLinks ?? {}).filter(([id]) => id !== publisher.id)) });
            }} />;
        })}
      </Fold>}
    </div>;
  };

  const section = (target: Target, index: number): ReactNode => {
    const channel = channelOf(target.telegramChannelId);
    if (!channel) return null;
    const chosen = sources[channel.id]?.link, name = postName(target), picksPost = !onePost || index === 0;
    if (folded && open !== channel.id) return <PickRow key={channel.id} aria-expanded={false} left={<Avatar channel name={channel.title} photoUrl={channel.photoUrl} />}
      title={channelName(channel.title)} caption={<>{picksPost && <>{name || (target.promoId === null ? say("пост позже", "post later") : <em className={styles.miss}>{say("выбери пост", "choose a post")}</em>)}<br /></>}
        {sharedUnused(target) ? say("свои ссылки каналов", "separate links") : chosen?.name ?? <em className={styles.miss}>{say("нет ссылки", "no link")}</em>}</>}
      right={<ChevronDown size={18} />} onClick={() => setOpen(channel.id)} />;
    return <section key={channel.id} className={folded ? styles.fold : styles.section}>
      <header><Avatar channel small name={channel.title} photoUrl={channel.photoUrl} /><b>{channelName(channel.title)}</b>
        {folded && <button type="button" className={shared.link} aria-expanded onClick={() => setOpen("")}>{say("Свернуть", "Collapse")}</button>}</header>
      {picksPost && cards(target, channel)}
      {link(target, channel)}
    </section>;
  };

  return <>
    {targets.length > 1 && <button type="button" className={shared.wide}
      onClick={() => setCreating(targets.flatMap((target) => { const channel = channelOf(target.telegramChannelId); return channel ? [{ channel, key: `${channel.id}|` }] : []; }))}>
      <Plus size={18} aria-hidden />{say("Новая ссылка каждому каналу", "A new link for every channel")}: {targets.length}</button>}
    {onePost && targets.length > 1 && <p className={shared.hint}>
      {say("Пост один: его выбираешь у первого канала, ссылки остальных добавятся в конец.", "There is one post: choose it at the first channel, links of the others are added at its end.")}</p>}
    {bot.error && <p role="alert" className={shared.warn}>{bot.error}</p>}
    {targets.map(section)}
    {writing && <PostEditorDialog title={say("Свой пост", "Own post")} post={own.post} channel={channelOf(targets[0]?.telegramChannelId ?? "")}
      bot={bot} target={own.botTarget} onChange={onOwnPost} onClose={() => setWriting(false)} />}
    {preview && <PostPreviewDialog {...preview} bot={bot} onClose={() => setPreview(null)} />}
    {picked && !creating.length && <LinkPickerDialog channel={picked} value={targets.find((target) => target.telegramChannelId === picking)?.inviteLinkId ?? ""}
      onPick={(chosen) => { onTarget(picking, { inviteLinkId: chosen.id }); setPicking(""); }}
      onCreate={() => setCreating([{ channel: picked, key: `${picking}|` }])} onClose={() => setPicking("")} />}
    {creating.length > 0 && <LinkCreateDialog queue={creating} title={(key) => linkTitle(key.split("|")[1] || undefined)}
      onClose={() => { setCreating([]); setPicking(""); }} onCreated={(key, created) => {
        const [channelId, publisherId] = key.split("|");
        const target = targets.find((item) => item.telegramChannelId === channelId);
        onTarget(channelId, publisherId
          ? { publisherInviteLinks: { ...target?.publisherInviteLinks, [publisherId]: { id: created.id, url: created.url } } }
          : { inviteLinkId: created.id });
      }} />}
  </>;
}
