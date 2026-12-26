"use client";

import { channelName } from "@/lib/channel-name";
import { useState } from "react";
import { Check, Plus } from "lucide-react";
import type { TelegramChannel, TelegramInviteLinkOption } from "@/lib/api";
import { TelegramInviteLinkCreateInline } from "@/components/features/telegram/telegram/telegram-invite-link-create-inline";
import { Button, Input, Modal } from "@/components/ui/v2/primitives";
import { isTelegramInviteLink, telegramInviteLinkOptionLabel } from "@/lib/features/telegram/telegram-invite-link-options";
import { useRegisterTelegramInviteLink } from "@/lib/features/telegram/use-register-telegram-invite-link";
import { useTelegramInviteLinkOptions } from "@/lib/features/telegram/use-telegram-invite-link-options";
import { PickRow, useCopy } from "./wizard-parts";
import styles from "./promotion-wizard.module.css";

export function LinkPickerDialog({ channel, value, hidden, onPick, onCreate, onClose }: {
  channel: TelegramChannel; value: string;
  /** Links that cannot be used here, for example taken by another folder. */
  hidden?: (id: string) => boolean;
  onPick: (link: { id: string; url: string; name?: string }) => void; onCreate: () => void; onClose: () => void;
}) {
  const { say } = useCopy();
  const [search, setSearch] = useState("");
  const pasted = isTelegramInviteLink(search);
  const options = useTelegramInviteLinkOptions({
    channelId: channel.id, selectedId: value, loadAllInitially: true, search: pasted ? "" : search, searchMinimumLength: 2,
  });
  const register = useRegisterTelegramInviteLink({ channelId: channel.id, onRegistered: (link, url) => onPick({ id: link.id, url: link.url || url }) });
  const known = options.links.filter((link) => !hidden?.(link.id)).filter((link) => pasted ? link.url === search.trim()
    : `${link.name} ${link.url}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <Modal open title={say("Ссылка-приглашение", "Invite link")} onClose={onClose} closeLabel={say("Назад", "Back")} loading={register.isPending}
    footer={<Button variant="secondary" className="w-full" onClick={onCreate}><Plus size={18} aria-hidden />{say("Создать новую ссылку", "Create a new link")}</Button>}>
    <p className={styles.hint}>{channelName(channel.title)}</p>
    <Input value={search} onChange={(event) => setSearch(event.target.value)} aria-label={say("Найти или вставить ссылку", "Find or paste a link")}
      placeholder={say("Найти или вставить ссылку", "Find or paste a link")} />
    {pasted && !known.length && <Button className="mt-3 w-full" onClick={() => register.mutate(search)}>
      {say("Проверить и добавить эту ссылку", "Verify and add this link")}
    </Button>}
    <div role="radiogroup" aria-label={say("Ссылки канала", "Channel links")}>
      {known.map((link) => <PickRow key={link.id} role="radio" aria-checked={link.id === value} title={telegramInviteLinkOptionLabel(link)}
        caption={link.url} right={link.id === value && <Check size={18} />} onClick={() => onPick(link)} />)}
    </div>
    {options.loading ? <p role="status" className={styles.hint}>{say("Загружаю ссылки…", "Loading links…")}</p>
      : options.error ? <p role="alert" className={styles.hint}>{say("Не удалось загрузить ссылки.", "Could not load links.")}</p>
        : !known.length && !pasted && <p className={styles.hint}>{say("Ссылок не нашлось.", "No links found.")}</p>}
  </Modal>;
}

/** Creates one link, or one per channel in turn: Telegram makes each of them for its own channel. */
export function LinkCreateDialog({ queue, title, onCreated, onClose }: {
  queue: readonly { channel: TelegramChannel; key: string }[]; title: (key: string) => string;
  onCreated: (key: string, link: Pick<TelegramInviteLinkOption, "id" | "url" | "name">) => void; onClose: () => void;
}) {
  const { say } = useCopy();
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const item = queue[index];
  if (!item) return null;
  return <Modal open title={say("Новая ссылка", "New link")} loading={pending} onClose={onClose} closeLabel={say("Назад", "Back")}
    headerAction={queue.length > 1 ? <span className="nx-count ml-auto">{index + 1} {say("из", "of")} {queue.length}</span> : undefined}>
    <p className={styles.hint}>{channelName(item.channel.title)}</p>
    <TelegramInviteLinkCreateInline key={item.key} channelId={item.channel.id} initialTitle={title(item.key)} open
      onOpenChange={() => undefined} onCancel={onClose} onPendingChange={setPending} onCreated={(link) => {
        onCreated(item.key, link);
        setPending(false);
        if (index + 1 < queue.length) setIndex(index + 1);
        else onClose();
      }} />
  </Modal>;
}
