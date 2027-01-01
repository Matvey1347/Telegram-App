import type { ReactNode } from "react";
import type { TelegramAdProduct, TelegramChannelNetworkOption, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import type { ReviewBlock } from "@/components/ui/v2/step-window";
import { hasCrossPromotionPostContent, hasReadyPartner, isExplicitLater, isExplicitPartnerLater } from "../../cross-promotion-submit-validation";
import { SummaryAvatar, SummaryChannels, SummaryEmoji, SummaryValue } from "../../../ad-sales/v2/new-sale/summary-value";
import { estimateViews } from "../../cross-promotion-plan-summary";
import { ownPromotionPost } from "../../own-promotion-publications";
import { renderSelectedPromoDraft } from "../../promo-invite-template";
import { describeChannels } from "./channel-picker";
import { orderedPublications } from "./exits";
import type { Partner } from "./partners";
import { publicationName, publicationLines, publicationPost } from "./publication-rows";
import type { PromotionForm } from "./promotion-form";
import type { TargetSource } from "./target-source";
import { dayLabel } from "./when-step";
import { channelsCount, type Copy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

type Input = {
  copy: Copy;
  form: PromotionForm;
  channels: readonly TelegramChannel[];
  networks: readonly TelegramChannelNetworkOption[];
  products: Readonly<Record<string, readonly TelegramAdProduct[]>>;
  sources: Readonly<Record<string, TargetSource>>;
  /** Who the form names, when they are known already. */
  partner?: Partner;
  onPreview: (post: TelegramSystemBotPostDraft, channel?: TelegramChannel) => void;
};

/** What the promotion still lacks. It is saved as a draft until this list is empty. */
export function missingParts({ copy: { say }, form, channels, sources, allowDebtOnly = true }: Pick<Input, "copy" | "form" | "channels" | "sources"> & { allowDebtOnly?: boolean }) {
  const { exits, targets, direct } = form;
  // A default post or link that is still on its way is not missing yet.
  const arrived = (target: (typeof targets)[number]) => sources[target.clientId ?? target.telegramChannelId]?.loading === false;
  const title = (id: string) => channelName(channels.find((channel) => channel.id === id)?.title) || "—";
  const parts: string[] = [];
  const placements = direct ? orderedPublications(exits) : [];
  const ready = placements.some((item) => hasCrossPromotionPostContent(item.post));
  const canDefer = ready || allowDebtOnly && direct && hasReadyPartner(targets, form.usesOwnPost ? "CUSTOM" : "PROMO", form.ownPost);
  parts.push(...placements.flatMap((item, index) => hasCrossPromotionPostContent(item.post) || canDefer && isExplicitLater(item) ? []
    : [placements.length > 1 ? `${say("пост", "the post of")} «${publicationName({ say }, index)}»` : say("пост партнёра", "the partner post")]));
  const needsPost = direct ? targets : targets.slice(0, 1);
  if (form.usesOwnPost) {
    if (!hasCrossPromotionPostContent(form.ownPost)) parts.push(say("свой пост", "your own post"));
  } else parts.push(...needsPost.filter((target) => !(direct && canDefer && isExplicitPartnerLater(target)) && !target.customPost && (target.promoId === null || !target.promoId && arrived(target))).map((target) => `${say("пост для", "a post for")} «${title(target.telegramChannelId)}»`));
  const linked = (target: (typeof targets)[number]) => target.inviteLinkId ||
    !direct && exits.publisherIds.every((id) => target.publisherInviteLinks?.[id]);
  parts.push(...targets.filter((target) => !(direct && canDefer && !form.usesOwnPost && isExplicitPartnerLater(target)) && !linked(target) && arrived(target)).map((target) => `${say("ссылка", "a link")} «${title(target.telegramChannelId)}»`));
  return parts;
}

export function promotionReview({ copy, form, channels, networks, products, sources, partner, onPreview }: Input) {
  const { say, locale } = copy, { direct, exits, targets } = form;
  const title = (id: string) => channelName(channels.find((channel) => channel.id === id)?.title) || "—";
  const channelOf = (id: string) => channels.find((channel) => channel.id === id);
  const face = (id: string) => <SummaryAvatar channel name={channelOf(id)?.title ?? ""} url={channelOf(id)?.photoUrl} />;
  /** A post in a few words; the whole one opens on top. The subject tells several such buttons apart. */
  const withPreview = (text: ReactNode, subject: string, whole?: TelegramSystemBotPostDraft, channel?: TelegramChannel): ReactNode => whole ? <>
    <div>{text}</div>
    <button type="button" className={styles.link} aria-label={`${say("Посмотреть", "Preview")}: ${subject}`} onClick={() => onPreview(whole, channel)}>{say("Посмотреть", "Preview")}</button>
  </> : text;
  const plan = orderedPublications(exits);
  const at = ({ settings, date, time }: (typeof plan)[number], id: string) => `${dayLabel(settings.dates?.[id] || date, locale)} ${settings.times[id] || time}`;
  const when = direct ? [] : exits.publisherIds.map((id) => [title(id), plan.map((item) => at(item, id)).join("\n")] as const);
  /** Every publication is a card, equal ones too: the owner must see that a post goes out twice. */
  const mine: ReviewBlock[] = plan.map((item, index) => {
    const name = publicationName(copy, index);
    return { title: name, rows: [
      ...publicationLines(copy, item, exits.publisherIds, products).map(([line, ids]) => [line, <div key={line} className="grid gap-1.5">
        {ids.map((id) => <SummaryValue key={id} icon={face(id)}>{title(id)}</SummaryValue>)}</div>] as const),
      [say("Пост", "Post"), withPreview(isExplicitLater(item)
        ? say("Добавим позже — время не забронировано", "Added later — time is not reserved")
        : publicationPost(copy, item), name,
        hasCrossPromotionPostContent(item.post) ? item.post : undefined, channelOf(exits.publisherIds[0]))],
    ] };
  });
  const views = (items: typeof plan) => {
    const result = estimateViews(items.flatMap(({ settings }) => exits.publisherIds.map((id) => products[id]?.find((product) => product.id === settings.formatIds[id])?.estimatedViews)));
    if (result.views === null) return say("пока нет данных", "no data yet");
    const part = result.covered < result.count ? `\n${say(`данные есть по ${result.covered} из ${result.count} выходов`, `known for ${result.covered} of ${result.count} placements`)}` : "";
    return `≈ ${result.views.toLocaleString(locale)}${part}`;
  };
  const forecast: ReviewBlock["rows"] = [
    ...(plan.length > 1 ? plan.map((item, index) => [publicationName(copy, index), views([item])] as const) : []),
    [say("Всего просмотров", "Views in total"), views(plan)],
  ];
  const keyOf = (target: (typeof targets)[number]) => target.clientId ?? target.telegramChannelId;
  const post = (target: (typeof targets)[number]) => form.usesOwnPost || target.customPost ? hasCrossPromotionPostContent(target.customPost ?? form.ownPost) ? say("Свой пост", "Own post") : ""
    : sources[keyOf(target)]?.promos?.find((promo) => promo.id === target.promoId)?.title ?? "";
  const postText = (target: (typeof targets)[number]) => !direct && target !== targets[0] ? "" : post(target) ||
    (direct && isExplicitPartnerLater(target)
      ? say("Добавим позже — время не забронировано", "Added later — time is not reserved") : say("решим позже", "decide later"));
  const postWithIcon = (target: (typeof targets)[number]) => {
    const text = postText(target);
    if (!text) return "";
    const promo = form.usesOwnPost ? undefined : sources[keyOf(target)]?.promo;
    return promo?.iconPresentation
      ? <SummaryValue icon={<SummaryEmoji icon={promo.iconPresentation} name={promo.title} />}>{text}</SummaryValue>
      : text;
  };
  const linkOf = (id: string) => sources[id]?.link;
  const shortLink = (url: string) => url.length > 12 ? `…${url.slice(-8)}` : url;
  const creator = (link: NonNullable<ReturnType<typeof linkOf>>) => link.creatorUsername
    ? `@${link.creatorUsername.replace(/^@/, "")}`
    : [link.creatorFirstName, link.creatorLastName].filter(Boolean).join(" ");
  /** What is really sent: a channel with a separate link never uses the shared one. */
  const links = (target: (typeof targets)[number], none: string) => {
    const { publisherInviteLinks } = target;
    if (direct && !form.usesOwnPost && isExplicitPartnerLater(target)) return say("выберем позже", "chosen later");
    const separate = direct ? [] : exits.publisherIds.filter((publisher) => publisherInviteLinks?.[publisher]);
    const shared = linkOf(keyOf(target)), usesShared = direct || !separate.length || separate.length < exits.publisherIds.length;
    return [
      ...(usesShared ? [shared ? `${[shared.name, creator(shared)].filter(Boolean).join(" · ")}\n${shortLink(shared.url)}` : none] : []),
      ...separate.map((publisher) => `${title(publisher)}: ${shortLink(publisherInviteLinks![publisher].url)}`),
    ].join("\n");
  };
  const side = direct ? say("Партнёр рекламирует", "The partner advertises") : say("Продвигаем", "We advertise");
  /** What the partner is given. A post whose link is not there yet is not ready, so it is not shown as one. */
  const partnerPost = (target: (typeof targets)[number]) => {
    if (!form.usesOwnPost && isExplicitPartnerLater(target)) return undefined;
    const source = sources[keyOf(target)];
    if (!source?.link) return undefined;
    if (target.customPost) return hasCrossPromotionPostContent(target.customPost) ? target.customPost : undefined;
    if (form.usesOwnPost) return hasCrossPromotionPostContent(form.ownPost) ? form.ownPost : undefined;
    return source.promo && renderSelectedPromoDraft(source.promo, source.link.url);
  };
  /** The posts of my channels, built as they are sent. Channels with links of their own get different posts. */
  const ownPosts = () => {
    const groups = new Map<string, { post: TelegramSystemBotPostDraft; ids: string[] }>();
    for (const id of exits.publisherIds) {
      const post = ownPromotionPost(form.usesOwnPost ? "CUSTOM" : "PROMO", form.ownPost, targets, ({ telegramChannelId }) => ({
        promo: sources[telegramChannelId]?.promo, inviteLink: linkOf(telegramChannelId) }), id);
      if (!post) continue;
      const key = JSON.stringify(post), group = groups.get(key);
      if (group) group.ids.push(id);
      else groups.set(key, { post, ids: [id] });
    }
    return [...groups.values()];
  };
  const postRow = (target: (typeof targets)[number]): ReactNode => {
    const id = target.telegramChannelId, text = postWithIcon(target);
    if (direct) return withPreview(text, title(id), partnerPost(target), channelOf(id));
    const posts = ownPosts();
    if (!posts.length) return text;
    if (posts[0].ids.length === exits.publisherIds.length) return withPreview(text, title(id), posts[0].post, channelOf(posts[0].ids[0]));
    return <><div>{text}</div>{posts.map(({ post, ids }) => {
      const names = ids.map(title).join(", ");
      return <div key={ids[0]}>{withPreview(names, names, post, channelOf(ids[0]))}</div>;
    })}</>;
  };
  const creative: ReviewBlock[] = !direct && targets.length > 2
    ? [{ title: `${side}: ${channelsCount(copy, targets.length)}`, rows: targets.map((target) =>
      [title(target.telegramChannelId), <>{postWithIcon(target)}<div className="whitespace-pre-line">{links(target, say("ссылка не выбрана", "no link"))}</div></>] as const) }]
    : targets.map((target) => ({
      title: `${direct ? say("У партнёра", "At the partner") : side}: ${title(target.telegramChannelId)}`,
      icon: face(target.telegramChannelId),
      rows: [
        ...(postText(target) ? [[say("Пост", "Post"), postRow(target)] as const] : []),
        [say("Ссылка", "Link"), links(target, say("не выбрана", "not chosen"))] as const,
      ],
    }));
  const contact = form.contact.trim(), partnerName = partner?.username || partner?.name || contact;
  const kind: ReviewBlock[] = direct
    ? [{ title: say("Взаимопиар", "Mutual promotion"), rows: [[say("Партнёр", "Partner"),
      <SummaryValue key="partner" icon={<SummaryAvatar name={partnerName} url={partner?.photoUrl} />}>{partnerName}</SummaryValue>]] }]
    : [{ title: say("Вид", "Type"), rows: [[say("Вид", "Type"), say("Свои каналы", "My channels")]] }];
  return {
    kind,
    where: [{ title: say("Мои каналы", "My channels"), rows: [[say("Где выйдет", "Goes out in"),
      <SummaryValue key="where" icon={<SummaryChannels channels={channels.filter(({ id }) => exits.publisherIds.includes(id))} />}>
        {describeChannels(copy, exits.publisherIds, channels, networks)}</SummaryValue>]] }] as ReviewBlock[],
    when: [{ title: say("Когда", "When"), rows: when }] as ReviewBlock[],
    creative,
    /** What goes out on my side in a mutual promotion, and how many views it should bring. */
    mine,
    forecast,
  };
}
