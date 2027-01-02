"use client";

import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import type { TelegramAdvertiserChannel } from "@telegram-system/shared";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { Button, Input, Modal } from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/v2/primitives";
import { StepField } from "@/components/ui/v2/step-parts";
import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
import { telegramAdSalesApi } from "@/lib/api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
import { LinkError } from "./crm-client-link-row";
import { clientChannelsKey, clientLinksKey, linkErrorKey, nameNeeded, useLinkText } from "./crm-client-link-text";
import { RegionalChannelsForm } from "./regional-channels-form";

type Mode = "one" | "several";

/** One window for adding channels. `several` is off while the API has no regional grids: then only one can be added. */
export function AddClientChannels({ advertiserId, several, existingUrls, onBusyChange }: {
  advertiserId: string; several: boolean; existingUrls?: string[]; onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useLinkText();
  const [open, setOpen] = useState(false);
  const [chosen, setMode] = useState<Mode>("one");
  const [busy, setBusy] = useState(false);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const mode = several ? chosen : "one";
  const label = t("crmClients.channels.add");
  const close = () => setOpen(false);
  const changeBusy = (value: boolean) => { setBusy(value); onBusyChange(value); };
  return <div>
    <Button type="button" onClick={() => { setMode("one"); setOpen(true); }}><Plus size={16} aria-hidden />{label}</Button>
    <Modal open={open} centered={mode === "one"} size={mode === "one" ? "xs" : "sm"} title={label} closeDisabled={busy} onClose={close}
      footer={<div ref={setFooter} className="flex flex-wrap justify-end gap-2" />}>
      <div className="space-y-4">
        {several && <SegmentedControl ariaLabel={t("crmClients.channels.howMany")} value={mode} disabled={busy} onChange={setMode} options={[
          { value: "one", label: t("crmClients.channels.one") },
          { value: "several", label: t("crmClients.channels.several") },
        ]} />}
        {mode === "one"
          ? <OneChannelForm advertiserId={advertiserId} footer={footer} onDone={close} onBusyChange={changeBusy} />
          : <RegionalChannelsForm advertiserId={advertiserId} footer={footer} existingUrls={existingUrls} onDone={close} onBusyChange={changeBusy} />}
      </div>
    </Modal>
  </div>;
}

const emptyChannel = () => ({ url: "", title: "", unknown: false });

function OneChannelForm({ advertiserId, footer, onDone, onBusyChange }: {
  advertiserId: string; footer: HTMLElement | null; onDone: () => void; onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useLinkText();
  const formId = useId();
  const client = useQueryClient();
  const [form, setForm] = useState(emptyChannel);
  const { url, title, unknown } = form;
  const drafts = useWorkspaceModalDrafts({
    namespace: `crm-client-channel:${advertiserId}`, workspaceId: selectedWorkspaceDraftScope(),
    open: true, enabled: true, value: form, createInitialValue: emptyChannel, schemaVersion: 1,
    isMeaningful: value => Boolean(value.url.trim()), onRestore: setForm,
  });
  const create = useMutation({
    mutationFn: () => telegramAdSalesApi.createAdvertiserChannel(advertiserId, {
      url: url.trim(), ...(title.trim() ? { title: title.trim() } : {}),
    }),
    onMutate: () => onBusyChange(true),
    onSettled: () => onBusyChange(false),
    onSuccess: async channel => {
      const key = clientChannelsKey(advertiserId);
      await client.cancelQueries({ queryKey: key });
      client.setQueryData<TelegramAdvertiserChannel[]>([...key, false], rows =>
        [channel, ...(rows ?? []).filter(row => row.id !== channel.id)]);
      void client.invalidateQueries({ queryKey: [...key, true] });
      void client.invalidateQueries({ queryKey: [...key, "pages"] });
      void client.invalidateQueries({ queryKey: clientLinksKey(advertiserId) });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() });
      drafts.clearCurrentDraft();
      onDone();
    },
    onError: error => { if (nameNeeded(error)) setForm({ ...form, unknown: true }); },
  });
  if (drafts.pendingDrafts.length) return <ModalDraftPicker drafts={drafts.pendingDrafts}
    titleFor={value => value.title || t("crmClients.channels.add")}
    onContinue={drafts.continueDraft} onDelete={drafts.deleteDraft} onCreateNew={drafts.createNewDraft} />;
  return <form id={formId} className="space-y-2" onSubmit={event => {
    event.preventDefault();
    if (!create.isPending && url.trim() && (!unknown || title.trim())) create.mutate();
  }}>
    <StepField label={t("crmClients.channels.url")}>
      <Input value={url} inputMode="url" maxLength={512} disabled={create.isPending} aria-label={t("crmClients.channels.url")}
        onChange={event => { setForm({ ...emptyChannel(), url: event.target.value }); create.reset(); }} />
    </StepField>
    {unknown && <StepField label={t("crmClients.channels.name")}>
      <Input value={title} maxLength={160} disabled={create.isPending} aria-label={t("crmClients.channels.name")}
        onChange={event => setForm({ ...form, title: event.target.value })} />
    </StepField>}
    {unknown && <p role="status" className="text-xs text-amber-200">{t("crmClients.channels.typeName")}</p>}
    <LinkError errorKey={linkErrorKey(create.error)} />
    {footer && createPortal(<Button type="submit" form={formId} loading={create.isPending}
      disabled={!url.trim() || (unknown && !title.trim())}>{t("crmClients.links.save")}</Button>, footer)}
  </form>;
}
