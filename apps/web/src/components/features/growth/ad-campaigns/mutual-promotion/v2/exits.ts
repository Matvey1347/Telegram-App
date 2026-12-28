import type { TelegramAdProduct, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import { emptyCrossPromotionPost, type AdditionalCrossPromotionPublisherPost, type CrossPromotionModalDraft, type MainPublication, type PostAnswer } from "../../cross-promotion-plan-draft";
import { hasCrossPromotionPostContent } from "../../cross-promotion-submit-validation";
import type { CrossPromotionPlacementSettingsValue } from "../../cross-promotion-placement-settings";

/** Everything that says where, when and with which format the partner post goes out on my side. */
export type Exits = Pick<CrossPromotionModalDraft, "publisherIds" | "date" | "time" | "publisherSettings" | "post">
  & {
  additionalPublisherPosts: AdditionalCrossPromotionPublisherPost[];
  /** Which publication stands first, when it is not the one the form started with, and what a person set in it by hand. */
  main?: MainPublication;
};
/** One day the partner post goes out on my side. The form keeps the first one in its own fields, the rest in a list. */
export type Publication = AdditionalCrossPromotionPublisherPost & { date: string; time: string };
export type Products = Readonly<Record<string, readonly Pick<TelegramAdProduct, "id" | "name">[]>>;

const fill = <T,>(ids: readonly string[], value: (id: string) => T) => Object.fromEntries(ids.map((id) => [id, value(id)]));
/** While no channel is chosen, a repeat keeps its day and time under an empty key instead of losing them. */
const keysOf = (ids: readonly string[]) => ids.length ? ids : [""];
const first = (values: Record<string, string> | undefined) => Object.values(values ?? {}).find(Boolean) ?? "";

export function publications(exits: Exits): [Publication, ...Publication[]] {
  return [
    { id: "main", ...exits.main, post: exits.post, settings: exits.publisherSettings, date: exits.date, time: exits.time },
    ...exits.additionalPublisherPosts.map((item) => ({ ...item, date: exitDate(item), time: exitTime(item) })),
  ];
}

/** The same publications as a person reads them: by day and hour. */
export const orderedPublications = (exits: Exits) => publications(exits).sort((left, right) => `${left.date || "9"} ${left.time}`.localeCompare(`${right.date || "9"} ${right.time}`));

function withPublications(exits: Exits, [first, ...rest]: readonly Publication[]): Exits {
  const { id, timeChosen, formatChosen, answer } = first;
  return {
    ...exits,
    main: id === "main" && !timeChosen && !formatChosen && !answer ? undefined : { id, timeChosen, formatChosen, answer },
    post: first.post, date: first.date, time: first.time, publisherSettings: first.settings,
    additionalPublisherPosts: rest.map(({ id: restId, post, settings, timeChosen: byHand, formatChosen: format, answer: from }) => ({ id: restId, post, settings, timeChosen: byHand, formatChosen: format, answer: from })),
  };
}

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

/** The publications the common format speaks for: the ones nobody changed by hand, or all when none is left. */
function formatFollowers(exits: Exits) {
  const all = publications(exits), untouched = all.filter((item) => !item.formatChosen);
  return untouched.length ? untouched : all;
}

/** Plans and older drafts carry no mark, so a time that differs from the first one, or between channels, is somebody's choice too. */
function withoutOwnTime(exits: Exits) {
  const open = publications(exits).filter((item) => !item.timeChosen && Object.values(item.settings.times).every((time) => !time || time === item.time));
  return open.filter(({ time }) => time === open[0].time);
}

/** Marks every own time before a change: later the first publication may be another one, and the difference would no longer show. */
function withOwnTimes(exits: Exits): Publication[] {
  const open = new Set(withoutOwnTime(exits).map(({ id }) => id));
  return publications(exits).map((item) => open.has(item.id) ? item : { ...item, timeChosen: true });
}

/** The publications the common time speaks for: the ones without a time of their own, or all when none is left. */
function timeFollowers(exits: Exits) {
  const open = withoutOwnTime(exits);
  return open.length ? open : publications(exits);
}

export const commonTime = (exits: Exits) => timeFollowers(exits)[0].time;
export const everyTimeChosen = (exits: Exits) => !withoutOwnTime(exits).length;

/** The format of all publications together, or "" while they differ. */
export function commonFormat(exits: Exits, products: Products) {
  const names = new Set(publications(exits).map(({ settings }) => chosenFormat(exits.publisherIds, settings, products)));
  return names.size === 1 ? [...names][0] : "";
}

/** Where the common time goes: every channel on its own day. A publication with its own time takes no part. */
export function followingSlots(exits: Exits) {
  const ids = new Set(timeFollowers(exits).map(({ id }) => id));
  return exitSlots(exits, (item) => ids.has(item.id)).filter(({ date }) => date);
}

const times = (exits: Exits, settings: CrossPromotionPlacementSettingsValue, time: string) =>
  ({ ...settings, times: fill(keysOf(exits.publisherIds), () => time) });

/** The common time moves every publication until a person sets its own, even if it is the same hour. */
export function withTime(exits: Exits, time: string): Exits {
  const ids = new Set(timeFollowers(exits).map(({ id }) => id));
  return withPublications(exits, withOwnTimes(exits).map((item) =>
    ids.has(item.id) ? { ...item, time, settings: times(exits, item.settings, time) } : item));
}

export function withFormat(exits: Exits, name: string, products: Products): Exits {
  const formatIds = fill(exits.publisherIds, (id) => formatId(products, id, name));
  const ids = new Set(formatFollowers(exits).map(({ id }) => id));
  return withPublications(exits, publications(exits).map((item) => ids.has(item.id) ? { ...item, settings: { ...item.settings, formatIds } } : item));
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

/** One more day. It starts with the common time and format and without a post: every publication has its own. */
export function addExit(exits: Exits, date: string, id: string): Exits {
  const { formatIds } = formatFollowers(exits)[0].settings;
  return {
    ...exits,
    additionalPublisherPosts: [...exits.additionalPublisherPosts, {
      id, post: emptyCrossPromotionPost(), settings: settle(keysOf(exits.publisherIds), { formatIds, times: {} }, date, commonTime(exits)),
    }],
  };
}

const exitDate = (item: AdditionalCrossPromotionPublisherPost) => first(item.settings.dates);
const exitTime = (item: AdditionalCrossPromotionPublisherPost) => first(item.settings.times);

/** Changes one publication and nothing else. An unknown id, such as a removed one an upload was made for, changes nothing. */
export function changePublication(exits: Exits, id: string, patch: { date?: string; time?: string; formatIds?: Record<string, string>; post?: TelegramSystemBotPostDraft; answer?: PostAnswer }): Exits {
  const { date, time, formatIds, post, answer } = patch;
  return withPublications(exits, withOwnTimes(exits).map((item) => item.id !== id ? item : {
    ...item,
    ...(post && { post }),
    ...(answer && { answer }),
    ...(date !== undefined && { date }),
    ...(time !== undefined && { time, timeChosen: true }),
    ...(formatIds && { formatChosen: true }),
    settings: {
      formatIds: formatIds ?? item.settings.formatIds,
      dates: date === undefined ? item.settings.dates : fill(keysOf(exits.publisherIds), () => date),
      times: time === undefined ? item.settings.times : fill(keysOf(exits.publisherIds), () => time),
    },
  }));
}

/** One channel of one publication goes its own way. */
export function changeChannel(exits: Exits, id: string, channelId: string, key: "dates" | "times" | "formatIds", value: string): Exits {
  return withPublications(exits, withOwnTimes(exits).map((item) => item.id !== id ? item : {
    ...item,
    ...(key === "times" && { timeChosen: true }),
    ...(key === "formatIds" && { formatChosen: true }),
    settings: { ...item.settings, [key]: { ...item.settings[key], [channelId]: value } },
  }));
}

/** The next publication takes the first place with its own id, day, time and post. The last one only loses its day. */
export function removePublication(exits: Exits, id: string): Exits {
  const rest = withOwnTimes(exits).filter((item) => item.id !== id);
  return rest.length ? withPublications(exits, rest) : withDay(exits, "");
}

/** Taking the day off would erase something a person entered. The last publication only loses its day, so nothing is erased. */
export function dayHoldsWork(exits: Exits, date: string) {
  const all = publications(exits), open = new Set(withoutOwnTime(exits).map(({ id }) => id));
  return all.length > 1 && all.some((item) => item.date === date && (!open.has(item.id) || item.formatChosen
    || hasCrossPromotionPostContent(item.post) || Object.values(item.answer?.kept ?? {}).some((kept) => hasCrossPromotionPostContent(kept.draft)) || new Set(Object.values(item.settings.dates ?? {})).size > 1));
}

/** A day chip: puts one more publication on the day, or takes off every publication that stands there. */
export function toggleDay(exits: Exits, date: string, id: string): Exits {
  const there = publications(exits).filter((item) => item.date === date);
  if (there.length) return there.reduce((current, item) => removePublication(current, item.id), exits);
  return exits.date ? addExit(exits, date, id) : withDay(exits, date);
}

export const exitSlots = (exits: Exits, only: (item: Publication) => boolean = () => true) =>
  publications(exits).filter(only).flatMap(({ settings, date, time }) => exits.publisherIds.map((channelId) =>
    ({ channelId, date: settings.dates?.[channelId] || date, time: settings.times[channelId] || time })));
