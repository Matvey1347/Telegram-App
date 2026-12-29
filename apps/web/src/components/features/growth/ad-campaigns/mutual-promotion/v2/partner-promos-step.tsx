"use client";

import { channelName } from "@/lib/channel-name";
import { Clock, Eye, Link2, Megaphone, Pencil, Plus } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { CrossPromotionTargetInput, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Modal } from "@/components/ui/v2/primitives";
import { renderSelectedPromoDraft } from "../../promo-invite-template";
import { isExplicitPartnerLater } from "../../cross-promotion-submit-validation";
import { LinkCreateDialog, LinkPickerDialog } from "./link-dialogs";
import type { PostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import { hasPost, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { OWN_POST } from "./post-answer";
import { OwnPostDialog, PostPreviewDialog, type OwnPost } from "./post-dialogs";
import type { TargetSource } from "./target-source";
import { Avatar, PickRow, RowIcon, useCopy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

type Target = CrossPromotionTargetInput;

/** What the partner publishes for me: promos added one by one, each with its channel, post and invite link. */
export function PartnerPromosStep({ targets, channels, sources, own, bot, linkTitle, onAdd, onRemove, onTarget, onPromo, onLater, onOwn, onOwnPost, onCustom, allowLater = true }: {
  targets: readonly Target[];
  channels: readonly TelegramChannel[];
  sources: Readonly<Record<string, TargetSource>>;
  own: OwnPost;
  bot: PostChoiceBot;
  linkTitle: () => string;
  allowLater?: boolean;
  onAdd: (channelId: string, clientId: string) => void;
  onRemove: (channelId: string) => void;
  onTarget: (channelId: string, patch: Partial<Target>) => void;
  onPromo: (channelId: string, promoId: string) => void;
  onLater: (channelId: string) => void;
  onOwn: () => void;
  onOwnPost: (update: (current: PostValue) => PostValue) => void;
  onCustom?: (id: string, post: TelegramSystemBotPostDraft) => void;
}) {
  const { say } = useCopy();
  const [adding, setAdding] = useState(false);
  /** The channel whose post or link is being chosen. */
  const [posting, setPosting] = useState<{ key: string; channelId: string } | null>(null);
  const [picking, setPicking] = useState("");
  const [writing, setWriting] = useState(false);
  const [writingKey, setWritingKey] = useState("");
  const [writingValue, setWritingValue] = useState<{ value: PostValue; seen?: TelegramSystemBotPostDraft; session: number }>({ value: { source: "bot", draft: null }, session: 0 });
  const writingSession = useRef(0);
  const latestPost = useRef<TelegramSystemBotPostDraft | undefined>(undefined);
  const writingTarget = targets.find((item) => (item.clientId ?? item.telegramChannelId) === writingKey);
  useLayoutEffect(() => { latestPost.current = writingTarget?.customPost; }, [writingTarget?.customPost, writingKey]);
  const [preview, setPreview] = useState<{ post: TelegramSystemBotPostDraft; channel: TelegramChannel } | null>(null);
  const [creating, setCreating] = useState<{ channel: TelegramChannel; key: string }[]>([]);
  const channelOf = (id: string) => channels.find((channel) => channel.id === id);
  const free = channels;
  const linkTargets = targets.filter((target) => own.on || !isExplicitPartnerLater(target));
  const ownPost = own.on && hasPost(own.value.draft) ? own.value.draft : null;
  const change = say("Сменить", "Change"), back = say("Назад", "Back");
  const postChannel = channelOf(posting?.channelId ?? ""), pickedTarget = targets.find((target) => (target.clientId ?? target.telegramChannelId) === picking);
  const linkChannel = channelOf(pickedTarget?.telegramChannelId ?? "");
  const megaphone = <RowIcon tone="bg-neutral-800"><Megaphone size={20} /></RowIcon>;

  return <>
    {targets.map((target) => {
      const channel = channelOf(target.telegramChannelId);
      if (!channel) return null;
      const key = target.clientId ?? channel.id;
      const waiting = bot.waitingFor === OWN_POST || bot.waitingFor === `target:${key}`;
      const source = sources[key], promo = source?.promos?.find(({ id }) => id === target.promoId), link = source?.link;
      const custom = !target.promoId && hasPost(target.customPost) ? target.customPost : null;
      const full = own.on ? ownPost ?? undefined : custom ?? (source?.promo && renderSelectedPromoDraft(source.promo, link?.url ?? ""));
      const post = own.on || custom ? ownPost || custom ? say("Свой пост", "Own post") : say("Свой пост ещё не написан", "The own post is not written yet")
        : promo?.title ?? (target.promoId ? "…" : isExplicitPartnerLater(target) ? say("Добавим позже", "Add later") : say("Пост не выбран", "No post chosen"));
      return <section key={key} className={styles.exit}>
        <header><Avatar channel small name={channel.title} photoUrl={channel.photoUrl} /><b>{channelName(channel.title)}</b>
          <button type="button" className={`${styles.link} !text-rose-300`} aria-label={`${say("Убрать", "Remove")}: ${channel.title}`}
            onClick={() => onRemove(key)}>{say("Убрать", "Remove")}</button></header>
        <PickRow left={promo?.iconPresentation ? <IconAvatar icon={promo.iconPresentation} label={promo.title} size="sm" decorative /> : megaphone}
          title={post} caption={waiting ? say("ждём свой пост из бота", "waiting for your own post from the bot") : say("пост, который разместит партнёр", "the post the partner publishes")}
          right={<span className="text-sm text-blue-300">{change}</span>} onClick={() => setPosting({ key, channelId: channel.id })} />
        {isExplicitPartnerLater(target) && !own.on ? <p className={styles.hint}>{say("Пост и ссылку выберем позже, время не забронировано.", "Choose the post and link later; time is not reserved.")}</p> : <PickRow left={<RowIcon tone="bg-blue-950 text-blue-300"><Link2 size={20} /></RowIcon>}
          title={link?.name || (target.inviteLinkId ? "…" : say("Выбрать ссылку", "Choose a link"))}
          caption={link?.url ?? say("без неё не посчитать, кто пришёл", "without it arrivals cannot be counted")}
          right={<span className="text-sm text-blue-300">{link ? change : ""}</span>} onClick={() => setPicking(key)} />}
        {full && <button type="button" className={styles.link} onClick={() => setPreview({ post: full, channel })}>
          <Eye size={18} aria-hidden className="mr-1.5 inline" />{say("Посмотреть целиком", "See the whole post")}</button>}
      </section>;
    })}
    {own.on && targets.length > 1 && <p className={styles.hint}>{say("Свой пост один на все каналы.", "Your own post is shared by all channels.")}</p>}
    <PickRow left={<RowIcon tone="bg-neutral-800"><Plus size={20} /></RowIcon>} title={say("Добавить промо", "Add a promo")} disabled={!free.length}
      caption={free.length ? say("пост, который разместит партнёр", "a post the partner publishes") : say("все каналы уже добавлены", "every channel is added already")}
      onClick={() => setAdding(true)} />
    {linkTargets.length > 1 && <button type="button" className={`${styles.wide} mt-3`}
      onClick={() => setCreating(linkTargets.flatMap((target) => { const channel = channelOf(target.telegramChannelId); return channel ? [{ channel, key: target.clientId ?? channel.id }] : []; }))}>
      <Plus size={18} aria-hidden />{say("Новая ссылка каждому каналу", "A new link for every channel")}: {linkTargets.length}</button>}

    {adding && <Modal open title={say("Какой канал рекламирует партнёр?", "Which channel does the partner advertise?")} onClose={() => setAdding(false)} closeLabel={back}>
      {free.map((channel) => <PickRow key={channel.id} left={<Avatar channel name={channel.title} photoUrl={channel.photoUrl} />} title={channelName(channel.title)}
        onClick={() => { const key = crypto.randomUUID(); onAdd(channel.id, key); setAdding(false); setPosting({ key, channelId: channel.id }); }} />)}
    </Modal>}
    {postChannel && posting && <Modal open title={say("Пост для партнёра", "The post for the partner")} onClose={() => setPosting(null)} closeLabel={back}>
      <p className={styles.hint}>{channelName(postChannel.title)}</p>
      <PickRow left={<RowIcon tone="bg-sky-950 text-sky-300"><Pencil size={20} /></RowIcon>} title={say("Создать пост", "Create a post")}
        caption={say("написать здесь или переслать боту", "write it here or forward it to the bot")}
        onClick={() => {
          const target = targets.find((item) => (item.clientId ?? item.telegramChannelId) === posting.key);
          const draft = target?.customPost ?? (own.on ? own.value.draft : null);
          setWritingKey(posting.key);
          setWritingValue({ value: { source: draft ? "write" : "bot", draft }, seen: target?.customPost, session: ++writingSession.current });
          setPosting(null); setWriting(true);
        }} />
      <h4 className={styles.title}>{say("Из промо", "From a promo")}</h4>
      <div role="radiogroup" aria-label={say("Из промо", "From a promo")}>
        {(sources[posting.key] ?? sources[posting.channelId])?.promos?.map((promo) => <PickRow key={promo.id} role="radio" aria-label={promo.title}
          aria-checked={!own.on && promo.id === targets.find((target) => (target.clientId ?? target.telegramChannelId) === posting.key)?.promoId}
          left={promo.iconPresentation ? <IconAvatar icon={promo.iconPresentation} label={promo.title} size="sm" decorative /> : megaphone}
          title={promo.title} right={<span className={styles.dot} />} onClick={() => { onPromo(posting.key, promo.id); setPosting(null); }} />)}
      </div>
      {!(sources[posting.key] ?? sources[posting.channelId])?.promos?.length && <p className={styles.hint} role="status">{(sources[posting.key] ?? sources[posting.channelId])?.loading !== false
        ? say("Загружаю промо…", "Loading promos…") : say("Готовых промо у канала ещё нет.", "This channel has no ready promo yet.")}</p>}
      {allowLater && <PickRow left={<RowIcon tone="bg-neutral-800"><Clock size={20} /></RowIcon>} title={say("Добавить позже", "Add later")}
        caption={say("пост и ссылку выберем позже", "choose the post and link later")} onClick={() => { onLater(posting.key); setPosting(null); }} />}
    </Modal>}
    {writing && (() => {
      const target = writingTarget, session = writingValue.session;
      const incoming = writingValue.value.source === "bot" && target?.customPost !== writingValue.seen ? target?.customPost : undefined;
      const value = incoming ? { ...writingValue.value, draft: incoming } : writingValue.value;
      return <OwnPostDialog own={onCustom ? { on: Boolean(target?.customPost), value } : own} channel={channelOf(target?.telegramChannelId ?? "")} bot={bot}
        owner={onCustom ? `target:${writingKey}` : OWN_POST} onChange={onCustom ? (update) => {
          setWritingValue((current) => {
            if (current.session !== session) return current;
            const latest = latestPost.current;
            const received = current.value.source === "bot" && latest !== current.seen ? latest : undefined;
            return { ...current, seen: latest, value: update(received ? { ...current.value, draft: received } : current.value) };
          });
        } : onOwnPost}
        onUse={onCustom ? () => { if (value.draft) onCustom(writingKey, value.draft); } : onOwn} onClose={() => setWriting(false)} />;
    })()}
    {preview && <PostPreviewDialog {...preview} connected={bot.connected === true} onClose={() => setPreview(null)} />}
    {linkChannel && !creating.length && <LinkPickerDialog channel={linkChannel} value={pickedTarget?.inviteLinkId ?? ""}
      onPick={(chosen) => { onTarget(picking, { inviteLinkId: chosen.id }); setPicking(""); }}
      onCreate={() => setCreating([{ channel: linkChannel, key: picking }])} onClose={() => setPicking("")} />}
    {creating.length > 0 && <LinkCreateDialog queue={creating} title={linkTitle} onClose={() => { setCreating([]); setPicking(""); }}
      onCreated={(channelId, created) => onTarget(channelId, { inviteLinkId: created.id })} />}
  </>;
}
