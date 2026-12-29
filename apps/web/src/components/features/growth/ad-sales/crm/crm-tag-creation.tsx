"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { isAxiosError } from "axios";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CrmTagSummary } from "@telegram-system/shared";
import { IconPicker } from "@/components/icons/icon-picker";
import { IconNameField } from "@/components/ui/v2/icon-name-field";
import { Button, ConfirmDeleteModal, Input, Modal, FormField } from "@/components/ui/primitives";
import { useAppearance } from "@/providers/appearance-provider";
import { patchInboxTag } from "@/lib/features/growth/crm-inbox-cache";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { useOptionalAppToast } from "@/providers/toast-provider";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { crmTagDisplayName } from "./crm-tag-presentation";
import { useUiText } from "@/i18n/ui-text";

const colors = [
  ["Sky blue", "#38bdf8"], ["Blue", "#3b82f6"], ["Purple", "#a78bfa"],
  ["Pink", "#ec4899"], ["Red", "#ef4444"], ["Orange", "#f97316"],
  ["Yellow", "#f59e0b"], ["Green", "#22c55e"], ["Teal", "#14b8a6"],
  ["Gray", "#737373"],
] as const;

type EditableTag = Pick<CrmTagSummary, "id" | "name" | "color"> & {
  emojiPresentation?: CrmTagSummary["emojiPresentation"];
};

type Creation = {
  name?: string;
  edit?: EditableTag;
  remove?: EditableTag;
  onDeleted?: () => void;
  onCreated?: (tag: CrmTagSummary) => Promise<unknown>;
};
const CreationContext = createContext<((options?: Creation) => void) | null>(null);

export function useCrmTagCreation() {
  return useContext(CreationContext);
}

export function CrmTagCreationProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Creation | null>(null);
  return <CreationContext.Provider value={(options = {}) => setRequest(options)}>
    {children}
    {request?.remove ? <CrmTagDeletion tag={request.remove} onDeleted={request.onDeleted} onClose={() => setRequest(null)} />
      : request && <CrmTagCreation request={request} onClose={() => setRequest(null)} />}
  </CreationContext.Provider>;
}

function CrmTagDeletion({ tag, onDeleted, onClose }: { tag: EditableTag; onDeleted?: () => void; onClose: () => void }) {
  const tx = useUiText();
  const client = useQueryClient();
  const deletion = useMutation({
    mutationFn: () => telegramCrmApi.deleteTag(tag.id),
    onSuccess: () => {
      client.setQueryData<CrmTagSummary[]>(telegramCrmKeys.tags(), (tags) => tags?.filter(({ id }) => id !== tag.id));
      for (const key of [telegramCrmKeys.tags(), telegramCrmKeys.inboxFacets(), telegramCrmKeys.contactLists(),
        telegramCrmKeys.contactDetails(), telegramCrmKeys.inboxConversations(), telegramCrmKeys.inboxLists(), telegramCrmKeys.settings()]) {
        void client.invalidateQueries({ queryKey: key });
      }
      // No onClose here: the one-click delete already closed itself, and a late
      // close would dismiss a form the user opened meanwhile.
      onDeleted?.();
    },
  });
  return <ConfirmDeleteModal open entityName={crmTagDisplayName(tag, tx)}
    onConfirm={() => deletion.mutateAsync()} onClose={onClose} />;
}

function CrmTagCreation({ request, onClose }: { request: Creation; onClose: () => void }) {
  const tx = useUiText();
  const v2 = useAppearance().appearance.design === "v2";
  const existing = request.edit;
  const initialName = existing ? crmTagDisplayName(existing, tx) : request.name ?? "";
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState<string | null>(existing ? existing.color : colors[0][1]);
  const [emoji, setEmoji] = useState<string | null>(
    existing?.emojiPresentation?.type === "unicode" ? existing.emojiPresentation.value : null,
  );
  const palette = existing?.color && !colors.some(([, value]) => value === existing.color)
    ? [...colors, [tx("Current color"), existing.color] as const]
    : colors;
  const client = useQueryClient();
  const pushToast = useOptionalAppToast()?.pushToast ?? (() => undefined);
  const create = useMutation({
    mutationFn: async () => {
      const payload = { name: existing && name.trim() === initialName ? existing.name : name.trim(), color, emoji };
      const tag = existing
        ? await telegramCrmApi.updateTag(existing.id, payload)
        : await telegramCrmApi.createTag(payload);
      client.setQueryData<CrmTagSummary[]>(telegramCrmKeys.tags(), (current = []) =>
        current.some(({ id }) => id === tag.id)
          ? current.map((item) => item.id === tag.id ? tag : item)
          : [...current, tag]);
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() });
      if (existing) {
        void client.invalidateQueries({ queryKey: telegramCrmKeys.contactDetails() });
        patchInboxTag(client, tag);
        void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxLists() });
      } else {
        await request.onCreated?.(tag);
      }
    },
    onSuccess: () => { pushToast(existing ? tx("Tag saved") : tx("Tag created"), "success"); onClose(); },
  });
  const nameConflict = isAxiosError<{ message?: string }>(create.error)
    && create.error.response?.status === 409
    && create.error.response.data?.message === "A tag with this name already exists";
  return <Modal open title={existing ? tx("Edit tag") : tx("Create tag")} size="sm" loading={create.isPending} onClose={onClose}
    footer={<div className="flex justify-end"><Button type="submit" form="crm-tag-form" loading={create.isPending} disabled={!name.trim() || create.isPending}>{existing ? tx("Save tag") : tx("Create tag")}</Button></div>}>
    <form id="crm-tag-form" className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      if (name.trim() && !create.isPending) create.mutate();
    }}>
      {v2 ? <IconNameField label={tx("Name")}
        picker={{ buttonLabel: tx("Choose emoji"), allowImages: false, disabled: create.isPending,
          icon: emoji ? { type: "unicode", value: emoji } : null, onEmojiChange: setEmoji, onChange: () => undefined }}
        input={{ value: name, onChange: (event) => setName(event.target.value), maxLength: 48, disabled: create.isPending }} /> :
        <FormField as="label" label={tx("Name")}><Input value={name} onChange={(event) => setName(event.target.value)} maxLength={48} disabled={create.isPending} /></FormField>}
      <fieldset disabled={create.isPending}>
        <legend className="mb-2 text-sm">{tx("Color")}</legend>
        <div className="flex flex-wrap gap-2">
          {palette.map(([label, value]) => <button type="button" key={value} aria-label={tx(label)} title={tx(label)}
            aria-pressed={color === value} onClick={() => setColor(value)}
            className="size-7 rounded-full ring-offset-2 ring-offset-neutral-950 focus-visible:ring-2 aria-pressed:ring-2"
            style={{ backgroundColor: value }} />)}
        </div>
      </fieldset>
      {!v2 && <IconPicker buttonLabel={tx("Choose emoji")} allowImages={false} disabled={create.isPending}
        icon={emoji ? { type: "unicode", value: emoji } : null} onEmojiChange={setEmoji} onChange={() => undefined} />}
      {create.isError && <p role="alert" className="text-sm text-rose-300">{nameConflict
        ? tx("A tag with this name already exists in this workspace.")
        : tx("Could not save the tag. Try again.")}</p>}
    </form>
  </Modal>;
}
