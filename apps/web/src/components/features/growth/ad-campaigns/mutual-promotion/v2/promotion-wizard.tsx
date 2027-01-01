"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CrossPromotionPlan, TelegramAdProduct, TelegramChannelNetworkOption, TelegramSystemBotPostDraft } from "@telegram-system/shared";
import type { TelegramChannel, telegramSystemBotApi } from "@/lib/api";
import { withPost, withSource, type PostValue } from "@/components/features/telegram/post-choice/post-value";
import { usePostChoiceBot } from "@/components/features/telegram/post-choice/use-post-choice-bot";
import { forgetOwnPostImports } from "@/hooks/telegram-post-import-poll-coordinator";
import { SegmentedControl } from "@/components/ui/v2/primitives";
import { StepWindow, type StepProblem, type WindowStep } from "@/components/ui/v2/step-window";
import { channelName } from "@/lib/channel-name";
import { crossPromotionPlanKeys, crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { channelLocalDateKey, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { canonicalTelegramUsername } from "../../../crm/crm-client-field";
import type { PromotionKind } from "../../cross-promotion-create-steps";
import { PlanPlacements } from "../../ad-campaign-placements-panel";
import { hasCrossPromotionPostContent, isExplicitLater, isExplicitPartnerLater } from "../../cross-promotion-submit-validation";
import { placementLinkName } from "../../placement-link-name";
import type { useCrossPromotionDraftState } from "../../use-cross-promotion-draft-state";
import { ChannelPicker } from "./channel-picker";
import { CreativeStep } from "./creative-step";
import { exitSlots, orderedPublications, publications, withMissingFormats, withPublishers, type Exits } from "./exits";
import { PartnerPromosStep } from "./partner-promos-step";
import { findPartner, findSamePromotion, type Partner } from "./partners";
import { changePost, OWN_POST, postValue, promotionImportOwner } from "./post-answer";
import { PostPreviewDialog } from "./post-dialogs";
import { publicationName, PublicationRows } from "./publication-rows";
import { PublisherChannels } from "./publisher-channels";
import type { PromotionForm } from "./promotion-form";
import { missingParts, promotionReview } from "./promotion-review";
import { TargetSourceLoader, type TargetSource } from "./target-source";
import { isPastSlot, usePromotionSlots } from "./use-promotion-slots";
import { dayLabel, WhenStep } from "./when-step";
import { useRecentClients, WhoStep } from "./who-step";
import { channelsCount, useCopy, Warning } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

/** Every deal sold by the workspace starts from the shortest usual format, the owner changes it in one tap. */
const USUAL_FORMAT = "1/24";
const NO_PLANS: CrossPromotionPlan[] = [];

export function KindTabs({ kind, onKind }: { kind: PromotionKind; onKind?: (kind: PromotionKind) => void }) {
  const { say } = useCopy();
  return onKind ? <SegmentedControl tabs value={kind} onChange={onKind} ariaLabel={say("Вид", "Type")} options={[
    { value: "DIRECT_MUTUAL", label: say("Взаимопиар", "Mutual") },
    { value: "OWN_CHANNELS", label: say("Свои каналы", "My channels") },
    { value: "FOLDER", label: say("Папка", "Folder") },
  ]} /> : null;
}

export function PromotionWizard({ form, plan, lockedDraft, deferred = false, notice, drafts, meaningful, timezone, loading, channels, networks, products, productsReady, connection, onKind, onClose, onSchedule, onSaveDraft }: {
  form: PromotionForm;
  /** A saved draft being continued. */
  plan: CrossPromotionPlan | null;
  lockedDraft?: boolean;
  /** Every own exit of this saved promotion is added later: its window may still defer them, and it is no form draft. */
  deferred?: boolean;
  notice?: string;
  drafts: ReturnType<typeof useCrossPromotionDraftState>["drafts"];
  meaningful: boolean;
  timezone: string;
  loading: boolean;
  channels: readonly TelegramChannel[];
  networks: readonly TelegramChannelNetworkOption[];
  products: Readonly<Record<string, readonly TelegramAdProduct[]>>;
  productsReady: boolean;
  /** The system bot of the user; undefined while it is not known. */
  connection?: Awaited<ReturnType<typeof telegramSystemBotApi.connection>>;
  onKind?: (kind: PromotionKind) => void;
  onClose: () => void;
  onSchedule: (sources: Readonly<Record<string, TargetSource>>) => Promise<StepProblem | false | undefined>;
  onSaveDraft: () => Promise<StepProblem | undefined>;
}) {
  const copy = useCopy(), { say, locale } = copy;
  const editingPlan = Boolean(plan && (plan.status !== "DRAFT" || lockedDraft));
  const { direct, exits, setExits, targets } = form;
  const [touched, setTouched] = useState(false);
  const [picked, setPicked] = useState<Partner>();
  const [preview, setPreview] = useState<{ post: TelegramSystemBotPostDraft; channel?: TelegramChannel }>();
  const [sources, setSources] = useState<Record<string, TargetSource>>({});
  const plans = useQuery({ queryKey: crossPromotionPlanKeys.combined, queryFn: crossPromotionPlansApi.listAll, enabled: direct }).data ?? NO_PLANS;
  const base = useRecentClients(direct);
  const placements = orderedPublications(exits);
  const targetIds = targets.map((target) => target.telegramChannelId);
  const planned = exitSlots(exits);
  const taken = usePromotionSlots(exits.publisherIds, planned.map(({ date }) => date), timezone).takenAt(planned);

  const { setTargets } = form;
  const onSource = useCallback((id: string, source: TargetSource) => setSources((current) => ({ ...current, [id]: source })), []);
  const onTarget = useCallback((id: string, patch: Partial<(typeof targets)[number]>) => {
    setTargets((current) => current.map((target) => (target.clientId ?? target.telegramChannelId) === id ? { ...target, ...patch } : target));
  }, [setTargets]);
  const onDefault = useCallback((id: string, patch: Partial<(typeof targets)[number]>) => {
    const row = targets.find((target) => (target.clientId ?? target.telegramChannelId) === id);
    if (editingPlan && plan?.targets.some(target => (target.clientId ?? target.telegramChannelId) === id || (id.startsWith("legacy-") && !target.clientId && target.telegramChannelId === row?.telegramChannelId))) return;
    setTargets((current) => {
      if (patch.inviteLinkId && current.some((target) => (target.clientId ?? target.telegramChannelId) !== id && target.inviteLinkId === patch.inviteLinkId)) return current;
      return current.map((target) => (target.clientId ?? target.telegramChannelId) === id ? { ...target, ...patch } : target);
    });
  }, [editingPlan, plan, setTargets, targets]);

  /** Everything the user answers goes through here: only then closing asks about the draft. */
  const act = <A extends unknown[]>(change: (...args: A) => void) => (...args: A) => { setTouched(true); change(...args); };
  const latest = useRef(exits), latestOwn = useRef(form.own);
  useLayoutEffect(() => { latest.current = exits; latestOwn.current = form.own; });
  /** The step writes its suggestion first, so the formats join that one instead of putting the earlier day and time back. */
  const suggest = (next: Exits) => { latest.current = next; setExits(next); };
  useEffect(() => {
    if (!direct || !productsReady || editingPlan) return;
    const complete = withMissingFormats(latest.current, products, USUAL_FORMAT);
    if (complete !== latest.current) form.fillDefaults(complete);
  });
  const importOwner = plan?.id ?? drafts.currentDraft?.id;
  const bot = usePostChoiceBot({
    workspaceId: connection?.currentWorkspaceId, botUsername: connection?.botUsername, connected: connection ? connection.connected : null, context: "Cross-promotion plan",
    scope: importOwner && promotionImportOwner(importOwner), enabled: !loading,
    // Any other answer ends the wait, so the post that comes was asked for last, also before the window was closed.
    onImported: (owner, draft) => {
      const put = (value: PostValue) => withPost(withSource(value, "bot"), draft);
      if (owner.startsWith("target:")) {
        const id = owner.slice("target:".length);
        if (targets.some((target) => (target.clientId ?? target.telegramChannelId) === id)) form.chooseTargetPost(id, draft);
        return;
      }
      if (owner !== OWN_POST) return editExits((current) => changePost(current, owner, put));
      form.chooseOwnPost();
      editOwn(put);
    },
  });
  const editExits = (update: (current: Exits) => Exits) => {
    setTouched(true); latest.current = update(latest.current); setExits(latest.current);
    // The publication that waited for its post is gone.
    if (bot.waitingFor && bot.waitingFor !== OWN_POST && !bot.waitingFor.startsWith("target:") && !publications(latest.current).some(({ id }) => id === bot.waitingFor)) bot.cancel();
  };
  const change = (next: Exits) => editExits(() => next);
  const editOwn = (update: (current: PostValue) => PostValue) => { setTouched(true); latestOwn.current = update(latestOwn.current); form.setOwn(latestOwn.current); };
  // Asking the bot is the answer itself, so it is kept in the draft: the post must find it after a reload.
  const askingBot = { ...bot, take: (owner: string) => {
    const ask = (value: PostValue) => withSource(value, "bot");
    if (owner === OWN_POST) editOwn(ask); else if (!owner.startsWith("target:")) editExits((current) => changePost(current, owner, ask));
    return bot.take(owner);
  } };
  /** A promo is the answer instead of the own post, also of one still on its way. */
  const choosePromo = act((id: string, promoId: string | null) => { bot.cancel(OWN_POST); bot.cancel(`target:${id}`); form.choosePromo(id, promoId); });
  const forgetImports = (id = importOwner) => {
    if (id === importOwner) bot.cancel();
    if (id && connection?.currentWorkspaceId) forgetOwnPostImports(connection.currentWorkspaceId, "single", promotionImportOwner(id));
  };
  const windowDrafts: typeof drafts = {
    ...drafts,
    clearCurrentDraft: () => { forgetImports(); drafts.clearCurrentDraft(); },
    deleteDraft: (draft) => { forgetImports(draft.id); drafts.deleteDraft(draft); },
  };
  const missing = missingParts({ copy, form, channels, sources });
  const review = promotionReview({ copy, form, channels, networks, products, sources,
    partner: findPartner(plans, base.data?.items ?? [], form) ?? (picked && picked.advertiserId === form.advertiserId && picked.username === form.username ? picked : undefined),
    onPreview: (post, channel) => setPreview({ post, channel }) });
  const next = (count: number) => count ? say(`Далее: ${channelsCount(copy, count)}`, `Next: ${channelsCount(copy, count)}`) : undefined;
  const needChannel = (count: number) => count ? null : say("Выбери хотя бы один канал.", "Choose at least one channel.");
  const tabs = <KindTabs kind={form.kind} onKind={onKind} />;
  /** A mutual promotion has no step for the time alone: it is asked together with the partner post. */
  const whenId = direct ? "post" : "when";
  const setPublishers = (ids: string[]) => editExits((current) => withPublishers(current, ids));

  const checkWhen = () => {
    if (planned.some(({ date }) => !date)) return say("Выбери день.", "Choose a day.");
    if (planned.some(({ time }) => !time)) return say("Укажи время.", "Set the time.");
    if (!direct) return null;
    const settings = [exits.publisherSettings, ...exits.additionalPublisherPosts.map((item) => item.settings)];
    if (!productsReady) return say("Форматы каналов ещё загружаются. Нажми ещё раз через пару секунд.", "Channel formats are still loading. Try again in a few seconds.");
    if (settings.some(({ formatIds }) => exits.publisherIds.some((id) => products[id]?.length && !formatIds[id]))) return say("Выбери формат.", "Choose a format.");
    const same = findSamePromotion(plans.filter(({ id }) => id !== plan?.id), form, exitSlots(exits, (item) => !isExplicitLater(item)).map(({ channelId, date, time }) =>
      ({ channelId, at: zonedDateTimeToUtc(date, time, timezone).getTime() })));
    return same && `${say("Такой ВП уже есть", "This promotion already exists")}: ${same.title}. ${say("Выбери другое время.", "Pick another time.")}`;
  };

  const checkPosts = () => {
    const index = placements.findIndex((item) => (bot.waitingFor === item.id || postValue(item).source !== "later") && !hasCrossPromotionPostContent(item.post));
    if (index < 0) return null;
    const { id } = placements[index], { source } = postValue(placements[index]);
    const problem = bot.waitingFor === id
      ? say("Пост из бота ещё не пришёл. Дождись или выбери «Добавить позже».", "The bot has not received the post yet. Wait or choose “Add later”.")
      : source === "bot" ? say("Добавь пост или выбери «Добавить позже».", "Add the post or choose “Add later”.")
      : say("Добавь текст или хотя бы одну картинку.", "Add a text or at least one picture.");
    return placements.length > 1 ? `${publicationName(copy, index)}. ${problem}` : problem;
  };

  const who: WindowStep = {
    id: "who", question: say("С кем ВП?", "Who is the partner?"), review: review.kind,
    content: (nav) => <>{tabs}<WhoStep contact={form.contact} advertiserId={form.advertiserId} plans={plans} channels={channels} onType={act(form.typePartner)}
      onPick={act((partner) => { setPicked(partner); form.pickPartner(partner); nav.advance(); })}
      onRepeat={editingPlan ? undefined : act((last) => { bot.cancel(); form.repeat(last, channels); nav.goTo(whenId); })} /></>,
    validate: () => !form.contact.trim() ? say("Укажи партнёра.", "Name the partner.")
      : form.advertiserId || canonicalTelegramUsername(form.contact) ? null
        : say("Выбери партнёра из списка или укажи его @username.", "Pick the partner from the list or enter an @username."),
  };
  const where: WindowStep = {
    id: "where", question: say("Где выйдет?", "Where does it go out?"),
    review: review.where, nextLabel: next(exits.publisherIds.length), validate: () => needChannel(exits.publisherIds.length),
    content: <ChannelPicker channels={channels} networks={networks} value={exits.publisherIds} exclude={targetIds} onChange={setPublishers} />,
  };
  const whenStep = <WhenStep exits={exits} onChange={change} channels={channels} products={products} timezone={timezone} repeatable={direct}
    suggestTime={form.timeOpen} suggestDay={form.timeOpen && form.dayOpen} onSuggest={suggest} onTimeChosen={form.closeTime} onDayChosen={form.closeDay} />;
  const when: WindowStep = { id: "when", question: say("Когда выйдет?", "When does it go out?"), review: review.when, validate: checkWhen, content: whenStep };
  const their: WindowStep = {
    id: "their", question: say("Что продвигаем?", "What do we advertise?"),
    review: review.kind, nextLabel: next(targets.length), validate: () => needChannel(targets.length),
    content: <>{tabs}<ChannelPicker channels={channels} networks={networks} value={targetIds} exclude={exits.publisherIds} onChange={act(form.setTargetIds)} /></>,
  };
  const creative: WindowStep = {
    id: "creative", question: say("Какой пост и ссылка?", "Which post and link?"), review: review.creative,
    content: <CreativeStep targets={targets} channels={channels} publishers={channels.filter(({ id }) => exits.publisherIds.includes(id))}
      sources={sources} own={{ on: form.usesOwnPost, value: form.own }} bot={askingBot} onePost
      linkTitle={(id) => placementLinkName({ date: exits.date, partner: channels.find((channel) => channel.id === (id ?? exits.publisherIds[0]))?.title ?? "" })}
      onTarget={act(onDefault)} onPromo={choosePromo} onLater={(id) => choosePromo(id, null)}
      onOwn={act(form.chooseOwnPost)} onOwnPost={editOwn} />,
  };
  const promos: WindowStep = {
    id: "creative", question: say("Что рекламирует партнёр?", "What does the partner advertise?"), review: review.creative,
    validate: () => targets.length ? null : say("Добавь хотя бы одно промо.", "Add at least one promo."),
    content: <PartnerPromosStep targets={targets} channels={channels} sources={sources} bot={askingBot} allowLater={!editingPlan}
      own={{ on: form.usesOwnPost, value: form.own }}
      linkTitle={() => placementLinkName({ date: exits.date, partner: form.username || form.contact })}
      onAdd={act(form.addTarget)} onRemove={act((id) => { bot.cancel(`target:${id}`); form.removeTarget(id); })} onTarget={act(onTarget)} onPromo={choosePromo}
      onLater={(id) => choosePromo(id, null)} onOwn={act(form.chooseOwnPost)} onOwnPost={editOwn} onCustom={act(form.chooseTargetPost)} />,
  };
  /** The partner post on my side in one place: my channels, the day and time, then the post itself. */
  const mine: WindowStep = {
    id: "post", question: say("Что и когда выйдет у меня?", "What goes out on my side and when?"), review: review.mine,
    content: <>
      <PublisherChannels channels={channels} networks={networks} value={exits.publisherIds} onChange={setPublishers} />
      {whenStep}
      <PublicationRows exits={exits} channels={channels} products={products} bot={askingBot} timezone={timezone} planned={editingPlan && !deferred} onExits={editExits} />
    </>,
    validate: () => needChannel(exits.publisherIds.length) ?? checkWhen() ?? checkPosts(),
  };
  // Own channels start from what is advertised, a mutual promotion from the partner and ends with what goes out on my side.
  const ordered = direct ? [who, promos, mine] : [their, where, when, creative];

  async function save() {
    // The wait belongs to this draft of the browser and would end with it: the post would come to nobody.
    if (bot.waitingFor === OWN_POST || bot.waitingFor.startsWith("target:")) return { stepId: "creative", message: say("Свой пост из бота ещё не пришёл. Дождись его или останови ожидание.", "Your own post has not come from the bot yet. Wait for it or stop waiting.") };
    if (editingPlan) return onSchedule(sources);
    if (missing.length) return deferred ? { message: `${say("Не хватает", "Missing")}: ${missing.join(", ")}.` } : onSaveDraft();
    const needed = targets.filter((target) => !(direct && !form.usesOwnPost && isExplicitPartnerLater(target)));
    const used = needed.map((target) => sources[target.clientId ?? target.telegramChannelId]);
    if (used.some((source) => !source || source.loading)) return { message: say("Посты и ссылки ещё загружаются. Нажми ещё раз через пару секунд.", "Posts and links are still loading. Try again in a few seconds.") };
    const broken = needed.some((target, i) => target.inviteLinkId && !used[i].link || !form.usesOwnPost && target.promoId && !used[i].promo);
    if (broken) return { stepId: "creative", message: say("Не удалось загрузить выбранный пост или ссылку. Выбери их ещё раз.", "Could not load the chosen post or link. Choose them again.") };
    return onSchedule(sources);
  }

  const today = channelLocalDateKey(new Date(), timezone);
  return <>
    {targets.map((target) => <TargetSourceLoader key={target.clientId ?? target.telegramChannelId} target={target} onDefault={onDefault} onSource={onSource} />)}
    <StepWindow open title={plan ? say("Изменить", "Edit") : direct ? say("Взаимопиар", "Mutual promotion") : say("Свои каналы", "My channels")}
      steps={loading ? [] : editingPlan ? ordered.map(step=>({...step,validate:undefined})) : ordered} drafts={plan ? null : windowDrafts} dirty={touched && (meaningful || Boolean(plan))} onClose={onClose}
      startAt={plan ? null : undefined}
      notice={notice && <p role="alert" className="mb-2 text-sm text-rose-300">{notice}</p>}
      readOnlyReason={notice ? say("Не удалось подтвердить замену. Закройте окно и откройте ВП снова, чтобы проверить состояние.", "The replacement could not be confirmed. Close and reopen the promotion to check its state.")
        : plan?.additionInterrupted ? say("Публикация могла быть отправлена в Telegram; дождитесь проверки.", "A publication may have been sent to Telegram; wait for reconciliation.")
        : lockedDraft ? say("Черновик нельзя редактировать, пока публикация обрабатывается.", "This draft cannot be edited while its publication is being processed.") : undefined}
      submitLabel={editingPlan ? say("Сохранить изменения", "Save changes") : missing.length && !deferred ? say("Сохранить черновиком", "Save as a draft") : say("Поставить в расписание", "Schedule")}
      reviewNote={(nav) => <>
        {taken.length > 0 && <Warning title={say("Место уже занято", "The slot is taken")} action={say("Сменить время", "Change the time")} onAction={() => nav.goTo(whenId)}>
          {taken.slice(0, 3).map((slot) => <div key={slot.channelId + slot.date + slot.time}>
            «{channelName(channels.find(({ id }) => id === slot.channelId)?.title)}», {dayLabel(slot.date, locale, today)} {slot.time}{slot.title && `: ${slot.title}`}</div>)}
        </Warning>}
        {planned.some((slot) => isPastSlot(slot, timezone)) &&
          <Warning title={say("Одно из времён уже прошло", "One of the times has passed")} action={say("Сменить время", "Change the time")} onAction={() => nav.goTo(whenId)} />}
        {!editingPlan && missing.length > 0 && <p className={styles.hint}>{deferred ? say("Не хватает", "Missing") : say("Сохраним черновиком, в расписание не встанет. Не хватает", "It will be saved as a draft, not scheduled. Missing")}: {missing.join(", ")}.</p>}
      </>}
      reviewEnd={direct && <><section aria-label={say("Прогноз просмотров", "Views forecast")} className="nx-review">
        <header><b>{say("Прогноз просмотров", "Views forecast")}</b></header>
        {review.forecast.map(([caption, value]) => <div key={caption}><span>{caption}</span><span>{value}</span></div>)}
      </section><PlanPlacements plan={plan} /></>}
      onSubmit={save} />
    {preview && <PostPreviewDialog {...preview} connected={connection?.connected === true} onClose={() => setPreview(undefined)} />}
  </>;
}
