"use client";

import { ChevronDown, Plus } from "lucide-react";
import { useState } from "react";
import type { TelegramAdProduct } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { PostChoice } from "@/components/features/telegram/post-choice/post-choice";
import { withPost, withSource, type PostSource } from "@/components/features/telegram/post-choice/post-value";
import { SendPostButton } from "@/components/features/telegram/post-choice/send-post-button";
import type { PostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import { DateInput } from "@/components/ui/date-inputs";
import { TimeInput } from "@/components/ui/time-input";
import { Button } from "@/components/ui/v2/primitives";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { hasCrossPromotionPostContent } from "../../cross-promotion-submit-validation";
import { ChannelDifferences } from "./channel-differences";
import { addExit, changeChannel, changePublication, chosenFormat, commonFormats, exitSlots, orderedPublications, publications, removePublication, withFormat, type Exits, type Products, type Publication } from "./exits";
import { changePost, postValue } from "./post-answer";
import { usePromotionSlots } from "./use-promotion-slots";
import { dayLabel } from "./when-step";
import { PickRow, RowIcon, SlotChips, useCopy, type Copy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

/** "No post" is not offered: a promotion has nowhere to save it yet. */
const SOURCES: readonly PostSource[] = ["bot", "write", "later"];
/** A planned promotion is not saved without a post, so none of its posts is left for later. */
const PLANNED_SOURCES: readonly PostSource[] = ["bot", "write"];
export const publicationName = ({ say }: Pick<Copy, "say">, index: number) => `${say("Публикация", "Publication")} ${index + 1}`;

/** When a publication goes out, "Вс 27 дек. 14:10 · 1/72", with the channels it is true for: one line while they agree. */
export function publicationLines({ locale }: Pick<Copy, "locale">, { settings, date, time }: Publication, channelIds: readonly string[], products: Products) {
  const lines = new Map<string, string[]>();
  for (const id of channelIds.length ? channelIds : [""]) {
    const format = products[id]?.find((product) => product.id === settings.formatIds[id])?.name;
    const line = `${dayLabel(settings.dates?.[id] || date, locale)} ${settings.times[id] || time}${format ? ` · ${adProductLabel(format, locale === "ru")}` : ""}`;
    lines.set(line, [...lines.get(line) ?? [], id]);
  }
  return [...lines];
}

/** What the post of a publication is, in a few words. */
export function publicationPost({ say }: Pick<Copy, "say">, publication: Publication, waiting = false) {
  if (waiting) return say("ждём из бота", "waiting for the bot");
  if (postValue(publication).source === "later") return say("добавим позже", "added later");
  if (!hasCrossPromotionPostContent(publication.post)) return say("поста ещё нет", "no post yet");
  return publication.post.text.trim().slice(0, 80) || say("картинка без текста", "a picture without text");
}

/** Every chosen day as a row of its own. One tap opens its day, time and format, another one its post. */
export function PublicationRows({ exits, channels, products, bot, timezone, planned, onExits }: {
  exits: Exits;
  channels: readonly TelegramChannel[];
  products: Readonly<Record<string, readonly TelegramAdProduct[]>>;
  bot: PostChoiceBot;
  timezone: string;
  /** The promotion is already in the schedule. */
  planned?: boolean;
  /** Applied to the answers as they are now: an upload finishing late must not bring an old schedule back. */
  onExits: (change: (current: Exits) => Exits) => void;
}) {
  const copy = useCopy(), { say } = copy;
  const [open, setOpen] = useState<{ id: string; part: "when" | "post" }>();
  const toggle = (id: string, part: "when" | "post") => setOpen(open?.id === id && open.part === part ? undefined : { id, part });
  const rows = orderedPublications(exits).filter(({ date }, _, all) => date || all.length > 1);
  const channel = channels.find(({ id }) => id === exits.publisherIds[0]);
  const chevron = (shown: boolean) => <ChevronDown size={18} aria-hidden className={shown ? "rotate-180" : undefined} />;
  const whenOf = (item: Publication) => {
    const lines = publicationLines(copy, item, exits.publisherIds, products);
    return lines.length === 1 ? lines[0][0] : say("по каналам по-разному", "differs per channel");
  };
  return <>
    <h4 className={styles.title}>{say("Публикации", "Publications")}</h4>
    {!rows.length && <p className={styles.hint}>{say("Выбери день, и здесь появится публикация.", "Choose a day and its publication appears here.")}</p>}
    {rows.map((item, index) => {
      const name = publicationName(copy, index), waiting = bot.waitingFor === item.id, ready = hasCrossPromotionPostContent(item.post);
      const when = open?.id === item.id && open.part === "when", post = open?.id === item.id && open.part === "post";
      const from = rows.findIndex((other) => other.id !== item.id && hasCrossPromotionPostContent(other.post));
      return <section key={item.id} aria-label={name} className={styles.publication}>
        <PickRow aria-expanded={when} title={name} caption={whenOf(item)} right={chevron(when)} onClick={() => toggle(item.id, "when")} />
        {when && <PublicationWhen name={name} item={item} exits={exits} channels={channels} products={products} timezone={timezone} onExits={onExits}
          onRemove={() => { setOpen(undefined); onExits((current) => removePublication(current, item.id)); }} />}
        <PickRow aria-expanded={post} onClick={() => toggle(item.id, "post")} right={chevron(post)}
          left={!ready && <RowIcon tone="bg-neutral-800"><Plus size={20} /></RowIcon>}
          title={ready ? say("Пост партнёра", "The partner post") : say("Добавить публикацию для этого размещения", "Add the post for this placement")}
          caption={publicationPost(copy, item, waiting)} />
        {post && <>
          {!ready && from >= 0 && <Button variant="secondary" className="mb-3 w-full"
            onClick={() => { bot.cancel(item.id); onExits((current) => changePost(current, item.id, (value) => withPost(withSource(value, "write"), rows[from].post))); }}>
            {say("Взять пост", "Take the post")}: {publicationName(copy, from)}</Button>}
          <PostChoice owner={item.id} bot={bot} sources={planned ? PLANNED_SOURCES : SOURCES} channel={channel ?? {}} channelId={channel?.id}
            // Any other answer ends the wait: while it goes on, the bot is the one chosen last.
            value={waiting ? withSource(postValue(item), "bot") : postValue(item)}
            onChange={(update) => onExits((current) => changePost(current, item.id, update))}
            underPreview={ready && <SendPostButton connected={bot.connected === true} draft={item.post} />} />
        </>}
      </section>;
    })}
    {rows.length > 0 && <Button className="mt-3 w-full"
      onClick={() => onExits((current) => addExit(current, nextDay(current), `publisher-${crypto.randomUUID()}`))}>
      <Plus size={18} aria-hidden />{say("Добавить ещё публикацию", "Add one more post")}
    </Button>}
  </>;
}

function PublicationWhen({ name, item, exits, channels, products, timezone, onExits, onRemove }: {
  name: string; item: Publication; exits: Exits; channels: readonly TelegramChannel[]; products: Readonly<Record<string, readonly TelegramAdProduct[]>>;
  timezone: string; onExits: (change: (current: Exits) => Exits) => void; onRemove: () => void;
}) {
  const { say, locale } = useCopy(), ids = exits.publisherIds;
  // The same days as the common time asks for, so both read one answer of the server.
  const slots = usePromotionSlots(ids, exitSlots(exits).map(({ date }) => date), timezone);
  const change = (patch: Parameters<typeof changePublication>[2]) => onExits((current) => changePublication(current, item.id, patch));
  const formats = commonFormats(ids, products), format = chosenFormat(ids, item.settings, products);
  return <div className="pb-3">
    <div className={styles.fields}>
      <DateInput value={item.date} aria-label={`${say("Дата", "Date")}: ${name}`} frameLabel={say("Дата", "Date")} onChange={(event) => change({ date: event.target.value })} />
      <TimeInput value={item.time} aria-label={`${say("Время", "Time")}: ${name}`} frameLabel={say("Время", "Time")} onChange={(event) => change({ time: event.target.value })} />
    </div>
    <div role="group" aria-label={`${say("Слоты", "Slots")}: ${name}`} className={styles.chips}>
      <SlotChips options={slots.options(exitSlots(exits, ({ id }) => id === item.id).filter(({ date }) => date))} value={item.time} onPick={(time) => change({ time })} />
    </div>
    {formats.length > 0 && <div role="group" aria-label={`${say("Формат", "Format")}: ${name}`} className={styles.chips}>
      {formats.map((option) => <button key={option} type="button" aria-pressed={option === format}
        onClick={() => change({ formatIds: withFormat({ ...exits, main: undefined, additionalPublisherPosts: [] }, option, products).publisherSettings.formatIds })}>{adProductLabel(option, locale === "ru")}</button>)}
    </div>}
    {ids.length > 1 && <ChannelDifferences item={item} ids={ids} channels={channels} products={products}
      onChange={(channelId, key, value) => onExits((current) => changeChannel(current, item.id, channelId, key, value))}
      onSame={() => change({ date: item.date, time: item.time })} />}
    {publications(exits).length > 1 && <button type="button" className={`${styles.link} !text-rose-300`} aria-label={`${say("Убрать", "Remove")}: ${name}`} onClick={onRemove}>{say("Убрать", "Remove")}</button>}
  </div>;
}

function nextDay(exits: Exits) {
  const last = publications(exits).map(({ date }) => date).filter(Boolean).sort().at(-1);
  return last ? new Date(Date.parse(last) + 86_400_000).toISOString().slice(0, 10) : "";
}
