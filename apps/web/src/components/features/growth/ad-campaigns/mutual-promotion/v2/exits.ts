import type { TelegramAdProduct, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { AdditionalCrossPromotionPublisherPost, CrossPromotionModalDraft } from "../../cross-promotion-plan-draft";
import type { CrossPromotionPlacementSettingsValue } from "../../cross-promotion-placement-settings";

/** Everything that says where, when and with which format the partner post goes out on my side. */
export type Exits = Pick<CrossPromotionModalDraft, "publisherIds" | "date" | "time" | "publisherSettings" | "post">
  & {
  additionalPublisherPosts: AdditionalCrossPromotionPublisherPost[];
  /** Which publication stands first: a repeat keeps its id when it takes that place. Lives only while the window is open. */
  mainId?: string;
};
export type Products = Readonly<Record<string, readonly Pick<TelegramAdProduct, "id" | "name">[]>>;

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const fill = <T,>(ids: readonly string[], value: (id: string) => T) => Object.fromEntries(ids.map((id) => [id, value(id)]));
/** While no channel is chosen, a repeat keeps its day and time under an empty key instead of losing them. */
const keysOf = (ids: readonly string[]) => ids.length ? ids : [""];
const first = (values: Record<string, string> | undefined) => Object.values(values ?? {}).find(Boolean) ?? "";

/** Formats every chosen channel sells; a channel without a price list never narrows the choice. */
export function commonFormats(ids: readonly string[], products: Products) {
  const lists = ids.map((id) => (products[id] ?? []).map(({ name }) => name)).filter((names) => names.length);
  return [...new Set(lists[0])].filter((name) => lists.every((names) => names.includes(name)));
}

/** The one format all channels share, or "" while it is missing or differs. */
export function chosenFormat(ids: readonly string[], settings: CrossPromotionPlacementSettingsValue, products: Products) {
  const names = ids.filter((id) => products[id]?.length)
    .map((id) => products[id].find((product) => product.id === settings.formatIds[id])?.name ?? "");
  return names.length && names.every((name) => name === names[0]) ? names[0] : "";
}

const formatId = (products: Products, id: string, name: string) => products[id]?.find((product) => product.name === name)?.id ?? "";

/** Gives every channel its own date and time, so a channel added later never falls back to another day. */
function settle(ids: readonly string[], settings: CrossPromotionPlacementSettingsValue, date: string, time: string): CrossPromotionPlacementSettingsValue {
  return {
    formatIds: fill(ids, (id) => settings.formatIds[id] ?? ""),
    dates: fill(ids, (id) => settings.dates?.[id] || date),
    times: fill(ids, (id) => settings.times[id] || time),
  };
}

export function withPublishers(exits: Exits, ids: string[]): Exits {
  return {
    ...exits,
    publisherIds: ids,
    publisherSettings: settle(ids, exits.publisherSettings, exits.date, exits.time),
    additionalPublisherPosts: exits.additionalPublisherPosts.map((item) => ({
      ...item, settings: settle(keysOf(ids), item.settings, first(item.settings.dates), first(item.settings.times)),
    })),
  };
}

export function withDay(exits: Exits, date: string): Exits {
  return { ...exits, date, publisherSettings: { ...exits.publisherSettings, dates: fill(exits.publisherIds, () => date) } };
}

const follows = (item: AdditionalCrossPromotionPublisherPost, time: string) =>
  !item.timeChosen && Object.values(item.settings.times).every((value) => value === time);

/** Where the main time goes: every channel on its own day. A repeat with its own time takes no part. */
export const followingSlots = (exits: Exits) =>
  exitSlots({ ...exits, additionalPublisherPosts: exits.additionalPublisherPosts.filter((item) => follows(item, exits.time)) }).filter(({ date }) => date);

/** Repeats follow the main time until a person sets their own, even if it is the same hour. */
export function withTime(exits: Exits, time: string): Exits {
  const all = (ids: readonly string[]) => fill(ids, () => time);
  return {
    ...exits,
    time,
    publisherSettings: { ...exits.publisherSettings, times: all(exits.publisherIds) },
    additionalPublisherPosts: exits.additionalPublisherPosts.map((item) =>
      follows(item, exits.time) ? { ...item, settings: { ...item.settings, times: all(keysOf(exits.publisherIds)) } } : item),
  };
}

export function withFormat(exits: Exits, name: string, products: Products): Exits {
  const formatIds = fill(exits.publisherIds, (id) => formatId(products, id, name));
  return {
    ...exits,
    publisherSettings: { ...exits.publisherSettings, formatIds },
    additionalPublisherPosts: exits.additionalPublisherPosts.map((item) => ({ ...item, settings: { ...item.settings, formatIds } })),
  };
}

/** Channels chosen after the format get the same format. Returns the same object when nothing is missing. */
export function withMissingFormats(exits: Exits, products: Products, preferred: string): Exits {
  const complete = (settings: CrossPromotionPlacementSettingsValue) => {
    const known = exits.publisherIds.map((id) => products[id]?.find((product) => product.id === settings.formatIds[id])?.name).filter(Boolean);
    const name = known.length ? known[0]! : preferred;
    const missing = exits.publisherIds.filter((id) => !settings.formatIds[id] && formatId(products, id, name));
    return missing.length ? { ...settings, formatIds: { ...settings.formatIds, ...fill(missing, (id) => formatId(products, id, name)) } } : settings;
  };
  const publisherSettings = complete(exits.publisherSettings);
  const additionalPublisherPosts = exits.additionalPublisherPosts.map((item) => {
    const settings = complete(item.settings);
    return settings === item.settings ? item : { ...item, settings };
  });
  return publisherSettings === exits.publisherSettings && additionalPublisherPosts.every((item, i) => item === exits.additionalPublisherPosts[i])
    ? exits : { ...exits, publisherSettings, additionalPublisherPosts };
}

export function addExit(exits: Exits, date: string, id: string): Exits {
  return {
    ...exits,
    additionalPublisherPosts: [...exits.additionalPublisherPosts, {
      id, post: exits.post, settings: settle(keysOf(exits.publisherIds), { formatIds: exits.publisherSettings.formatIds, times: {} }, date, exits.time),
    }],
  };
}

export const exitDate = (item: AdditionalCrossPromotionPublisherPost) => first(item.settings.dates);
export const exitTime = (item: AdditionalCrossPromotionPublisherPost) => first(item.settings.times);

export function changeExit(exits: Exits, id: string, patch: { date?: string; time?: string; post?: TelegramSystemBotPostDraft }): Exits {
  return {
    ...exits,
    additionalPublisherPosts: exits.additionalPublisherPosts.map((item) => item.id !== id ? item : {
      ...item,
      post: patch.post ?? item.post,
      ...(patch.time === undefined ? {} : { timeChosen: true }),
      settings: {
        ...item.settings,
        dates: patch.date === undefined ? item.settings.dates : fill(keysOf(exits.publisherIds), () => patch.date!),
        times: patch.time === undefined ? item.settings.times : fill(keysOf(exits.publisherIds), () => patch.time!),
      },
    }),
  };
}

export const removeExit = (exits: Exits, id: string): Exits =>
  ({ ...exits, additionalPublisherPosts: exits.additionalPublisherPosts.filter((item) => item.id !== id) });

/** A day chip: the first day is the main publication, every other day repeats the post. */
export function toggleDay(exits: Exits, date: string, id: string): Exits {
  if (exits.date === date) {
    const [next, ...rest] = exits.additionalPublisherPosts;
    return next
      ? { ...exits, mainId: next.id, date: exitDate(next), time: exitTime(next), post: next.post, publisherSettings: next.settings, additionalPublisherPosts: rest }
      : withDay(exits, "");
  }
  const kept = exits.additionalPublisherPosts.filter((item) => exitDate(item) !== date);
  if (kept.length < exits.additionalPublisherPosts.length) return { ...exits, additionalPublisherPosts: kept };
  return exits.date ? addExit(exits, date, id) : withDay(exits, date);
}

export const mainId = (exits: Exits) => exits.mainId ?? "main";

/** A result that may arrive late goes to the publication it was made for, and is dropped when that one is gone. */
export const withPublicationPost = (exits: Exits, id: string, post: TelegramSystemBotPostDraft) =>
  id === mainId(exits) ? withPost(exits, post) : changeExit(exits, id, { post });

/** Repeats follow the main post until one of them gets a text of its own. */
export function withPost(exits: Exits, post: TelegramSystemBotPostDraft): Exits {
  return {
    ...exits,
    post,
    additionalPublisherPosts: exits.additionalPublisherPosts.map((item) => same(item.post, exits.post) ? { ...item, post } : item),
  };
}

export const exitSlots = (exits: Exits) => [
  { settings: exits.publisherSettings, date: exits.date, time: exits.time },
  ...exits.additionalPublisherPosts.map((item) => ({ settings: item.settings, date: exitDate(item), time: exitTime(item) })),
].flatMap(({ settings, date, time }) => exits.publisherIds.map((channelId) =>
  ({ channelId, date: settings.dates?.[channelId] || date, time: settings.times[channelId] || time })));
