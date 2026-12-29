"use client";

import { currencyLabel, withCurrency } from "@/lib/features/finance/currency-label";
import { ChevronRight, Link2, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { TelegramChannelNetworkOption } from "@telegram-system/shared";
import { telegramChannelNetworksApi, type TelegramChannel } from "@/lib/api";
import { networkKeys } from "@/lib/query-keys";
import { DateInput } from "@/components/ui/date-inputs";
import { TimeInput } from "@/components/ui/time-input";
import { SwitchTrack } from "@/components/ui/buttons";
import { SegmentedControl, Select } from "@/components/ui/v2/primitives";
import { StepWindow, type WindowStep } from "@/components/ui/v2/step-window";
import { placementLinkName } from "../../placement-link-name";
import { toPayload, type MutualPromotionFolderFormModal } from "../mutual-promotion-folder-form-modal";
import { folderDraftInstants, resolveFolderDraftTitle, type FolderDraft, type ParticipantDraft } from "../mutual-promotion-form-types";
import { useMutualPromotionFolderForm } from "../use-mutual-promotion-folder-form";
import { ChannelPicker, describeChannels } from "./channel-picker";
import { LinkCreateDialog, LinkPickerDialog } from "./link-dialogs";
import { KindTabs } from "./promotion-wizard";
import { dayLabel } from "./when-step";
import { channelsCount, Fold, LabelledInput, PickRow, RowIcon, useCopy } from "./wizard-parts";
import type { PromotionKind } from "../../cross-promotion-create-steps";
import styles from "./promotion-wizard.module.css";

type Props = Pick<Parameters<typeof MutualPromotionFolderFormModal>[0],
  "initialDraftId" | "timezone" | "channels" | "accounts" | "resourcesLoading" | "resourcesError" | "onClose" | "onSubmit"> & {
  onKind?: (kind: PromotionKind) => void;
};

const isAmount = (value: string) => /^\d+(\.\d{1,2})?$/.test(value.trim()) && Number(value) > 0;
const NO_NETWORKS: TelegramChannelNetworkOption[] = [];

/** A new folder, step by step. Posts are added in the folder itself, which opens right after saving. */
export function FolderWizard({ initialDraftId, timezone, channels, accounts, resourcesLoading, resourcesError, onKind, onClose, onSubmit }: Props) {
  const copy = useCopy(), { say, locale } = copy;
  const form = useMutualPromotionFolderForm({ open: true, folder: null, timezone, initialDraftId });
  const { draft, updateDraft, resolvedDraft: { participants } } = form;
  const networks = useQuery({ queryKey: networkKeys.options(), queryFn: telegramChannelNetworksApi.listOptions, staleTime: 24 * 60 * 60_000 }).data ?? NO_NETWORKS;
  const [touched, setTouched] = useState(false);
  const [picking, setPicking] = useState("");
  const [creating, setCreating] = useState<{ channel: TelegramChannel; key: string }[]>([]);
  const [created, setCreated] = useState<Record<string, { name: string; url: string }>>({});
  const saved = useRef(false);
  const edit = (patch: Partial<FolderDraft>) => { setTouched(true); updateDraft({ ...draft, participants, ...patch }); };
  const editEach = (patch: Partial<ParticipantDraft>, id?: string) =>
    edit({ participants: participants.map((item) => !id || item.channelId === id ? { ...item, ...patch } : item) });
  const channelOf = (id: string) => channels.find((channel) => channel.id === id);
  const ids = participants.map((item) => item.channelId);
  const options = [...(form.initialInviteLinksQuery.data ?? []), ...(form.inviteLinksQuery.data ?? [])];
  const linkOf = (item: ParticipantDraft) => options.find((link) => link.id === item.inviteLinkId) ?? created[item.inviteLinkId];
  const { enabled: paid, accountId, totalAmount } = draft.bulkExpense;
  const account = accounts.find((item) => item.id === accountId);
  const role = paid || participants.length > 0 && participants.every((item) => item.role === "PAID") ? "PAID" : "PUBLISHER";
  const roleName = (value: ParticipantDraft["role"]) => value === "PAID" ? say("Платное участие", "Paid participation") : say("Публикую", "I publish");
  // The classic window lets every channel have its own role and expense; a draft from there keeps them.
  const mixed = role === "PUBLISHER" && participants.some((item) => item.role === "PAID");
  const roleLabel = mixed ? say("Разная по каналам", "Differs per channel") : roleName(role);
  const separate = paid ? [] : participants.filter((item) => item.role === "PAID" && (item.accountId || item.amount));
  const recorded = paid || separate.length > 0;
  const expense = (amount: string, id: string) => {
    const from = accounts.find((item) => item.id === id);
    return [withCurrency(amount, from?.currency), from?.name].filter(Boolean).join(" · ");
  };
  const checkMoney = () => {
    const broken = separate.find((item) => !isAmount(item.amount) || !accounts.some(({ id }) => id === item.accountId));
    if (broken) return `${say("Укажи сумму и счёт", "Set the amount and the account")}: ${channelOf(broken.channelId)?.title ?? "—"}.`;
    if (!paid) return null;
    return !isAmount(totalAmount) ? say("Укажи сумму участия.", "Set the participation cost.") : accountId ? null : say("Выбери счёт.", "Choose an account.");
  };
  const shareExpense = () => edit({ bulkExpense: { ...draft.bulkExpense, enabled: true, accountId: accountId || separate[0]?.accountId || accounts[0]?.id || "" } });
  /** Off means nothing is recorded, so expenses of single channels go away too. */
  const dropExpenses = () => edit({ bulkExpense: { ...draft.bulkExpense, enabled: false }, participants: participants.map((item) => ({ ...item, accountId: "", amount: "" })) });
  const accountOptions = [<option key="" value="" hidden>{say("Выбери счёт", "Choose an account")}</option>,
    ...accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)];
  const linkTitle = (id: string) => placementLinkName({ date: draft.startsDate, partner: resolveFolderDraftTitle(draft) || channelOf(id)?.title || "" });
  const picked = channelOf(picking);

  const checkDates = () => {
    if (!draft.title.trim()) return say("Укажи название папки.", "Name the folder.");
    const { startsAt, endsAt } = folderDraftInstants(draft, timezone);
    if (!draft.startsDate || !draft.startsTime || !draft.endsDate || !draft.endsTime || !startsAt || !endsAt) return say("Укажи начало и конец.", "Set the start and the end.");
    if (Date.parse(endsAt) <= Date.parse(startsAt)) return say("Конец должен быть позже начала.", "The end must be later than the start.");
    return Date.parse(startsAt) < Date.now() ? say("Начало уже прошло.", "The start has passed.") : null;
  };
  const checkLinks = () => {
    if (!ids.length) return say("Выбери хотя бы один канал.", "Choose at least one channel.");
    if (form.initialInviteLinksQuery.isLoading) return say("Ссылки каналов ещё загружаются. Нажми ещё раз через пару секунд.", "Channel links are still loading. Try again in a few seconds.");
    const without = participants.filter((item) => !item.inviteLinkId).map((item) => channelOf(item.channelId)?.title);
    return without.length ? `${say("Нет ссылки для учёта", "No tracking link")}: ${without.join(", ")}. ${say("Открой «Ещё» и выбери её.", "Open “More” and choose it.")}` : null;
  };
  const dates = (label: string, date: "startsDate" | "endsDate", time: "startsTime" | "endsTime") => <>
    <h4 className={styles.title}>{label}</h4>
    <div className={styles.fields}>
      <DateInput value={draft[date]} aria-label={`${label}, ${say("дата", "date")}`} frameLabel={say("Дата", "Date")} onChange={(event) => edit({ [date]: event.target.value })} />
      <TimeInput value={draft[time]} aria-label={`${label}, ${say("время", "time")}`} frameLabel={say("Время", "Time")} onChange={(event) => edit({ [time]: event.target.value })} />
    </div>
  </>;

  const steps: WindowStep[] = [
    {
      id: "folder", question: say("Какая папка?", "Which folder?"), validate: checkDates,
      review: [{ title: say("Папка", "Folder"), rows: [
        [say("Название", "Title"), resolveFolderDraftTitle(draft)],
        [say("Начало", "Start"), `${dayLabel(draft.startsDate, locale)} ${draft.startsTime}`],
        [say("Конец", "End"), `${dayLabel(draft.endsDate, locale)} ${draft.endsTime}`],
        ...(draft.notes.trim() ? [[say("Заметки", "Notes"), draft.notes] as const] : []),
      ] }],
      content: <>
        <KindTabs kind="FOLDER" onKind={onKind} />
        <LabelledInput label={say("Название", "Title")} placeholder={say("название папки", "folder title")} value={draft.title} onChange={(event) => edit({ title: event.target.value })} />
        {dates(say("Начало", "Start"), "startsDate", "startsTime")}
        {dates(say("Конец", "End"), "endsDate", "endsTime")}
        <Fold title={say("Заметка", "Note")}>
          <LabelledInput label={say("Заметка", "Note")} placeholder={say("необязательно", "optional")} value={draft.notes} onChange={(event) => edit({ notes: event.target.value })} />
        </Fold>
      </>,
    },
    {
      id: "where", question: say("Какие каналы внутри?", "Which channels are inside?"), validate: checkLinks,
      nextLabel: ids.length ? say(`Далее: ${channelsCount(copy, ids.length)}`, `Next: ${channelsCount(copy, ids.length)}`) : undefined,
      review: [{ title: say("Каналы", "Channels"), rows: [
        [say("Каналы", "Channels"), describeChannels(copy, ids, channels, networks)], [say("Роль", "Role"), mixed ? participants.map((item) => `${channelOf(item.channelId)?.title ?? "—"}: ${roleName(item.role)}`).join("\n") : roleLabel],
        [say("Ссылка", "Link"), participants.map((item) => linkOf(item)?.name).filter(Boolean).join("\n")],
      ] }],
      content: resourcesError ? <p role="alert" className={styles.warn}>{say("Не удалось загрузить каналы или счета. Закрой окно и попробуй ещё раз.", "Could not load channels or accounts. Close the window and try again.")}</p> : <>
        <ChannelPicker channels={channels} networks={networks} value={ids} onChange={(next) => edit({ participants: next.map((channelId) =>
          participants.find((item) => item.channelId === channelId) ?? { channelId, role, inviteLinkId: "", accountId: "", amount: "" }) })} />
        {ids.length > 0 && <Fold title={`${say("Ещё", "More")}: ${roleLabel.toLowerCase()}, ${say("ссылки каналов", "channel links")}`}>
          <h4 className={styles.title}>{say("Моя роль", "My role")}</h4>
          <SegmentedControl<string> value={mixed ? "" : role} disabled={paid} ariaLabel={say("Моя роль", "My role")} onChange={(next) => editEach({ role: next as ParticipantDraft["role"] })} options={[
            { value: "PUBLISHER", label: say("Публикую", "I publish") }, { value: "PAID", label: say("Платное участие", "Paid participation") }]} />
          <h4 className={styles.title}>{say("Ссылка для учёта", "Tracking link")}</h4>
          {participants.map((item) => <PickRow key={item.channelId} left={<RowIcon tone="bg-blue-950 text-blue-300"><Link2 size={20} /></RowIcon>}
            title={channelOf(item.channelId)?.title} caption={linkOf(item)?.name ?? (item.inviteLinkId ? "…" : say("не выбрана", "not chosen"))}
            right={<ChevronRight size={18} />} onClick={() => { form.requestAllLinks(); setPicking(item.channelId); }} />)}
          <button type="button" className={`${styles.wide} mt-3`} onClick={() => setCreating(ids.flatMap((id) => { const channel = channelOf(id); return channel ? [{ channel, key: id }] : []; }))}>
            <Plus size={18} aria-hidden />{say("Новая только для этой папки", "New, only for this folder")}: {ids.length}</button>
        </Fold>}
      </>,
    },
    {
      id: "money", question: say("Участие платное?", "Is the participation paid?"),
      review: [{ title: say("Участие", "Participation"), rows: [[say("Платное", "Paid"), paid ? expense(totalAmount, accountId)
        : separate.map((item) => `${channelOf(item.channelId)?.title ?? "—"}: ${expense(item.amount, item.accountId)}`).join("\n") || say("нет", "no")]] }],
      validate: checkMoney,
      content: <>
        <PickRow role="switch" aria-checked={recorded} title={say("Платное участие", "Paid participation")} caption={say("записать расход", "record an expense")}
          right={<SwitchTrack checked={recorded} />} onClick={recorded ? dropExpenses : shareExpense} />
        {paid && <>
          <LabelledInput label={`${say("Сумма", "Amount")}${account ? `, ${currencyLabel(account.currency)}` : ""}`} inputMode="decimal" placeholder={say("на всех", "for all")} value={totalAmount}
            onChange={(event) => edit({ bulkExpense: { ...draft.bulkExpense, totalAmount: event.target.value.replace(",", ".") } })} />
          <Select value={accountId} aria-label={say("Счёт", "Account")} className="mt-3" onChange={(event) => edit({ bulkExpense: { ...draft.bulkExpense, accountId: event.target.value } })}>{accountOptions}</Select>
        </>}
        {separate.length > 0 && <>
          <p className={styles.hint}>{say("Расход записан отдельно по каналам.", "The expense is recorded per channel.")}</p>
          {separate.map((item) => {
            const title = channelOf(item.channelId)?.title ?? "—", currency = accounts.find(({ id }) => id === item.accountId)?.currency;
            return <div key={item.channelId} className={styles.group}>
              <LabelledInput label={[title, currencyLabel(currency)].filter(Boolean).join(", ")} inputMode="decimal" value={item.amount}
                onChange={(event) => editEach({ amount: event.target.value.replace(",", ".") }, item.channelId)} />
              <Select value={item.accountId} aria-label={`${say("Счёт", "Account")}: ${title}`} frameLabel={say("Счёт", "Account")}
                onChange={(event) => editEach({ accountId: event.target.value }, item.channelId)}>{accountOptions}</Select>
            </div>;
          })}
          <button type="button" className={styles.wide} onClick={shareExpense}>{say("Одна сумма на все каналы", "One amount for all channels")}</button>
        </>}
      </>,
    },
  ];

  return <>
    <StepWindow open title={say("Папка", "Folder")} steps={resourcesLoading ? [] : steps} drafts={form.modalDrafts} dirty={touched && form.isMeaningfulDraft(draft)}
      submitLabel={say("Создать папку", "Create folder")} onClose={() => { if (!saved.current) onClose(); }}
      onSubmit={async () => { await onSubmit(toPayload(form.resolvedDraft, timezone)); saved.current = true; }} />
    {picked && !creating.length && <LinkPickerDialog channel={picked} value={participants.find((item) => item.channelId === picking)?.inviteLinkId ?? ""}
      hidden={(id) => form.inviteLinksQuery.data?.some((link) => link.id === id && !link.available) ?? false}
      onPick={(link) => { remember(link); editEach({ inviteLinkId: link.id }, picking); setPicking(""); }}
      onCreate={() => setCreating([{ channel: picked, key: picking }])} onClose={() => setPicking("")} />}
    {creating.length > 0 && <LinkCreateDialog queue={creating} title={linkTitle} onClose={() => { setCreating([]); setPicking(""); }}
      onCreated={(id, link) => { remember(link); editEach({ inviteLinkId: link.id }, id); }} />}
  </>;

  function remember(link: { id: string; url: string; name?: string }) {
    setCreated((current) => ({ ...current, [link.id]: { name: link.name || link.url, url: link.url } }));
  }
}
