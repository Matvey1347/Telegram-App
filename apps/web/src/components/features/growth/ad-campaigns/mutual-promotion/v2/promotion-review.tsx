import type { TelegramChannelNetworkOption } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import type { ReviewBlock } from "@/components/ui/v2/step-window";
import { adProductLabel } from "@/lib/features/growth/ad-product-label";
import { hasCrossPromotionPostContent } from "../../cross-promotion-submit-validation";
import { describeChannels } from "./channel-picker";
import { exitDate, exitTime, type Products } from "./exits";
import type { PostMode } from "./post-step";
import type { PromotionForm } from "./promotion-form";
import type { TargetSource } from "./target-source";
import { dayLabel } from "./when-step";
import { channelsCount, type Copy } from "./wizard-parts";

type Input = {
  copy: Copy;
  form: PromotionForm;
  postMode: PostMode;
  channels: readonly TelegramChannel[];
  networks: readonly TelegramChannelNetworkOption[];
  products: Products;
  sources: Readonly<Record<string, TargetSource>>;
};

/** What the promotion still lacks. It is saved as a draft until this list is empty. */
export function missingParts({ copy: { say }, form, postMode, channels, sources }: Pick<Input, "copy" | "form" | "postMode" | "channels" | "sources">) {
  const { exits, targets, direct } = form;
  // A default post or link that is still on its way is not missing yet.
  const arrived = (target: (typeof targets)[number]) => sources[target.telegramChannelId]?.loading === false;
  const title = (id: string) => channels.find((channel) => channel.id === id)?.title ?? "—";
  const parts: string[] = [];
  if (direct && (postMode === "later" || !hasCrossPromotionPostContent(exits.post))) parts.push(say("пост партнёра", "the partner post"));
  else if (exits.additionalPublisherPosts.some((item) => !hasCrossPromotionPostContent(item.post))) parts.push(say("пост ещё одной публикации", "the post of one more publication"));
  const needsPost = direct ? targets : targets.slice(0, 1);
  if (form.usesOwnPost) {
    if (!hasCrossPromotionPostContent(form.ownPost)) parts.push(say("свой пост", "your own post"));
  } else parts.push(...needsPost.filter((target) => target.promoId === null || !target.promoId && arrived(target)).map((target) => `${say("пост для", "a post for")} «${title(target.telegramChannelId)}»`));
  const linked = (target: (typeof targets)[number]) => target.inviteLinkId ||
    !direct && exits.publisherIds.every((id) => target.publisherInviteLinks?.[id]);
  parts.push(...targets.filter((target) => !linked(target) && arrived(target)).map((target) => `${say("ссылка", "a link")} «${title(target.telegramChannelId)}»`));
  return parts;
}

export function promotionReview({ copy, form, postMode, channels, networks, products, sources }: Input) {
  const { say, locale } = copy, { direct, exits, targets } = form;
  const title = (id: string) => channels.find((channel) => channel.id === id)?.title ?? "—";
  const plan = [{ settings: exits.publisherSettings, date: exits.date, time: exits.time },
    ...exits.additionalPublisherPosts.map((item) => ({ settings: item.settings, date: exitDate(item), time: exitTime(item) }))];
  type Placements = Pick<(typeof plan)[number], "settings" | "date" | "time">;
  const at = ({ settings, date, time }: Placements, id: string) => `${dayLabel(settings.dates?.[id] || date, locale)} ${settings.times[id] || time}`;
  // Every placement is listed, equal ones too: the owner must see that a post goes out twice.
  const when = exits.publisherIds.map((id) => [title(id), plan.map((item) => {
    const format = direct && products[id]?.find((product) => product.id === item.settings.formatIds[id])?.name;
    return `${at(item, id)}${format ? ` · ${adProductLabel(format, locale === "ru")}` : ""}`;
  }).join("\n")] as const);
  const repeatAt = (item: Placements) => {
    const times = new Set(exits.publisherIds.map((id) => at(item, id)));
    return times.size === 1 ? [...times][0] : say("по каналам по-разному", "differs per channel");
  };
  const post = (id: string) => form.usesOwnPost ? hasCrossPromotionPostContent(form.ownPost) ? say("Свой пост", "Own post") : ""
    : sources[id]?.promos?.find((promo) => promo.id === targets.find((target) => target.telegramChannelId === id)?.promoId)?.title ?? "";
  const postText = (id: string) => !direct && id !== targets[0]?.telegramChannelId ? "" : post(id) || say("решим позже", "decide later");
  const linkOf = (id: string) => sources[id]?.link;
  /** What is really sent: a channel with a separate link never uses the shared one. */
  const links = ({ telegramChannelId: id, publisherInviteLinks }: (typeof targets)[number], none: string) => {
    const separate = direct ? [] : exits.publisherIds.filter((publisher) => publisherInviteLinks?.[publisher]);
    const shared = linkOf(id), usesShared = direct || !separate.length || separate.length < exits.publisherIds.length;
    return [
      ...(usesShared ? [shared ? `${shared.name}\n${shared.url}` : none] : []),
      ...separate.map((publisher) => `${title(publisher)}: ${publisherInviteLinks![publisher].url}`),
    ].join("\n");
  };
  const side = direct ? say("Партнёр рекламирует", "The partner advertises") : say("Продвигаем", "We advertise");
  const creative: ReviewBlock[] = targets.length > 2
    ? [{ title: `${side}: ${channelsCount(copy, targets.length)}`, rows: targets.map((target) =>
      [title(target.telegramChannelId), [postText(target.telegramChannelId), links(target, say("ссылка не выбрана", "no link"))].filter(Boolean).join("\n")] as const) }]
    : targets.map((target) => ({
      title: `${direct ? say("У партнёра", "At the partner") : side}: ${title(target.telegramChannelId)}`,
      rows: [
        ...(postText(target.telegramChannelId) ? [[say("Пост", "Post"), postText(target.telegramChannelId)] as const] : []),
        [say("Ссылка", "Link"), links(target, say("не выбрана", "not chosen"))] as const,
      ],
    }));
  const text = exits.post.text.trim().slice(0, 80);
  const partnerPost = postMode === "later" ? say("добавим позже", "added later")
    : postMode === "bot" ? hasCrossPromotionPostContent(exits.post) ? say("получен из бота", "received from the bot") : say("ждём из бота", "waiting for the bot")
      : text || (hasCrossPromotionPostContent(exits.post) ? say("картинка без текста", "a picture without text") : say("пусто", "empty"));
  const kind: ReviewBlock[] = [{ title: say("Вид", "Type"), rows: [
    [say("Вид", "Type"), direct ? say("ВП", "Mutual promotion") : say("Свои каналы", "My channels")],
    ...(direct ? [[say("Партнёр", "Partner"), form.contact.trim()] as const] : []),
  ] }];
  return {
    kind,
    where: [{ title: say("Мои каналы", "My channels"), rows: [[say("Где выйдет", "Goes out in"), describeChannels(copy, exits.publisherIds, channels, networks)]] }] as ReviewBlock[],
    when: [{ title: say("Когда", "When"), rows: when }] as ReviewBlock[],
    creative,
    post: [{ title: say("Пост партнёра у меня", "The partner post on my side"), rows: [
      [say("Пост", "Post"), partnerPost],
      ...exits.additionalPublisherPosts.map((item, i) => [`${say("Ещё публикация", "One more post")} ${i + 1}`, repeatAt({ settings: item.settings, date: exitDate(item), time: exitTime(item) })] as const),
    ] }] as ReviewBlock[],
  };
}
