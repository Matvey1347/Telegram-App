"use client";

import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import type { TelegramChannel, TelegramChannelNetwork, UpdateTelegramChannelNetworkPayload } from "@/lib/api";
import { MultiSelect } from "@/components/ui/primitives";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { storedChannelIds } from "../network-membership";
import { ChannelRowV2 } from "./channel-card-v2";
import { ActionRow } from "./channel-parts";
import type { ChannelActions } from "./channel-menu-v2";
import { ChannelWindowsV2 } from "./channel-windows-v2";
import styles from "./channels-v2.module.css";
import { ConfirmDeleteV2 } from "./confirm-delete-v2";
import { networkAbout, networkName } from "./network-name";
import { NetworkFiguresV2 } from "./network-figures-v2";
import { type ChannelText, useChannelText } from "./use-channel-text";
import { channelName } from "@/lib/channel-name";

export type NetworkCandidate = { id: string; title: string; photoUrl?: string | null };

export type NetworkActions = {
  onEdit: (network: TelegramChannelNetwork) => void;
  onDelete: (network: TelegramChannelNetwork) => void;
  onSave: (network: TelegramChannelNetwork, payload: UpdateTelegramChannelNetworkPayload) => void;
  saving: boolean;
  pendingDefault?: "isDefaultForVp" | "isDefaultForLeads";
};

/** Which channels are in the network. The "All" network stores the excluded ones instead. */
function MembersEditor({ network, candidates, text, onSave, saving, pendingDefault }: { network: TelegramChannelNetwork; candidates: readonly NetworkCandidate[]; text: ChannelText } & Pick<NetworkActions, "onSave" | "saving" | "pendingDefault">) {
  const { t } = text;
  const stored = storedChannelIds(network);
  // A member that was archived later is still a member, so it can be taken out.
  const archived = network.isSystem ? [] : network.channels.filter(({ id }) => !candidates.some((channel) => channel.id === id));
  const [ids, setIds] = useState(stored);
  const changed = ids.length !== stored.length || ids.some((id) => !stored.includes(id));
  const few = !network.isSystem && ids.length < 2;
  return (
    <>
      <h3 className={styles.heading}>{t("Состав сети", "Network membership")}</h3>
      <MultiSelect
        ariaLabel={t("Состав сети", "Network membership")}
        searchPlaceholder={t("Поиск каналов...", "Search channels...")}
        placeholder={t("Выберите каналы", "Select channels")}
        disabled={saving}
        options={[...candidates, ...archived].map(({ id, title, photoUrl }) => ({ value: id, label: title, iconUrl: photoUrl || undefined, iconFallback: title.slice(0, 1).toUpperCase() }))}
        value={network.isSystem ? candidates.filter(({ id }) => !ids.includes(id)).map(({ id }) => id) : ids}
        onChange={(next) => setIds(network.isSystem
          ? [...ids.filter((id) => !candidates.some((channel) => channel.id === id)), ...candidates.filter(({ id }) => !next.includes(id)).map(({ id }) => id)]
          : next)}
      />
      {few ? <p className={styles.note} data-tone="low">{t("В сети должно быть не меньше двух каналов", "A network needs at least two channels")}</p> : null}
      {changed && !few ? (
        <Button className={styles.sell} loading={saving && !pendingDefault} disabled={saving} onClick={() => onSave(network, network.isSystem ? { excludedTelegramChannelIds: ids } : { telegramChannelIds: ids })}>
          {t("Сохранить состав", "Save channels")}
        </Button>
      ) : null}
    </>
  );
}

export function NetworkWindowV2({ network, channels, candidates, channelActions, onEdit, onDelete, onSave, saving, pendingDefault, onClose }: {
  network: TelegramChannelNetwork;
  channels?: readonly TelegramChannel[];
  /** Channels that may be in a network; not tied to the filter of the Channels tab. */
  candidates?: readonly NetworkCandidate[];
  channelActions: ChannelActions;
  onClose: () => void;
} & NetworkActions) {
  const text = useChannelText();
  const { t, num, subscribers } = text;
  const [channelId, setChannelId] = useState<string>();
  const [open, setOpen] = useState<"figures" | "delete">();
  const byId = new Map(channels?.map((channel) => [channel.id, channel]));
  const channel = channelId ? byId.get(channelId) : undefined;
  const members = network.channels.map((channel) => channel.id).join();
  const about = networkAbout(network, text);
  return (
    <Modal open title={networkName(network, text)} closeLabel={t("Закрыть", "Close")} onClose={onClose}>
      <div className={styles.sheet}>
        {about ? <p className={styles.note}>{about}</p> : null}
        {network.canEdit && ([
          ["isDefaultForVp", t("Сеть по умолчанию для ВП", "Default network for mutual promotions")],
          ["isDefaultForLeads", t("Сеть по умолчанию для заливов", "Default network for lead deals")],
        ] as const).map(([field, label]) => typeof network[field] === "boolean" ? (
          <div className={styles.defaultSwitchRow} key={field}>
            <span>{label}</span>
            <div className={styles.defaultSwitchControls}>
              {saving && pendingDefault === field ? <LoaderCircle size={16} className="animate-spin" /> : null}
              <button type="button" role="switch" aria-label={label} aria-checked={network[field]} aria-busy={saving && pendingDefault === field}
                disabled={saving} className={styles.defaultSwitch} data-checked={network[field]}
                onClick={() => onSave(network, { [field]: !network[field] })}><span /></button>
            </div>
          </div>
        ) : null)}
        <h3 className={styles.heading}>{t("Каналы сети", "Network channels")}</h3>
        {network.channels.map((member) => {
          const full = byId.get(member.id);
          const count = member.currentSubscribersCount ?? member.subscribersCount;
          return full
            ? <ChannelRowV2 key={member.id} channel={full} onOpen={({ id }) => setChannelId(id)} />
            : <ActionRow key={member.id} title={channelName(member.title)} caption={count == null ? undefined : `${num(count)} ${subscribers(count)}`} href={`/telegram/channels/${member.id}`} />;
        })}
        {network.canEdit && candidates ? (
          <MembersEditor key={`${members}/${network.excludedTelegramChannelIds?.join()}`} network={network} candidates={candidates} text={text} onSave={onSave} saving={saving} pendingDefault={pendingDefault} />
        ) : null}
        {network.canDelete ? <Button variant="secondary" className={styles.remove} onClick={() => setOpen("delete")}><span data-tone="bad">{t("Удалить сеть", "Delete network")}</span></Button> : null}
        <ActionRow title={t("Название, цифры и описание", "Name, figures and description")} caption={t("расход, окупаемость, цены, сколько ушло", "spend, payback, prices, people lost")} onClick={() => setOpen("figures")} />
      </div>
      {channel ? <ChannelWindowsV2 key={channel.id} channel={channel} view="stats" {...channelActions} onClose={() => setChannelId(undefined)} /> : null}
      {open === "figures" ? <NetworkFiguresV2 network={network} text={text} onEdit={network.canEdit ? () => onEdit(network) : undefined} onClose={() => setOpen(undefined)} /> : null}
      {open === "delete" ? (
        <ConfirmDeleteV2 title={t(`Удалить сеть «${network.name}»?`, `Delete the network “${network.name}”?`)} note={t("Каналы останутся, удалится только сеть.", "The channels stay; only the network is deleted.")}
          text={text} onKeep={() => setOpen(undefined)} onDelete={() => onDelete(network)} />
      ) : null}
    </Modal>
  );
}
