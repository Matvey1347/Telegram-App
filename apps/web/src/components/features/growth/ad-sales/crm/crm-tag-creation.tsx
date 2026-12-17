"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { isAxiosError } from "axios";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CrmTagSummary } from "@telegram-system/shared";
import { IconPicker } from "@/components/icons/icon-picker";
import { Button, ConfirmDeleteModal, Input, Modal } from "@/components/ui/primitives";
import { patchInboxTag } from "@/lib/features/growth/crm-inbox-cache";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { useOptionalAppToast } from "@/providers/toast-provider";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { crmTagDisplayName } from "./crm-tag-presentation";

const colors = [
  ["Голубой", "#38bdf8"], ["Синий", "#3b82f6"], ["Фиолетовый", "#a78bfa"],
  ["Розовый", "#ec4899"], ["Красный", "#ef4444"], ["Оранжевый", "#f97316"],
  ["Жёлтый", "#f59e0b"], ["Зелёный", "#22c55e"], ["Бирюзовый", "#14b8a6"],
  ["Серый", "#737373"],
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
  const client = useQueryClient();
  const deletion = useMutation({
    mutationFn: () => telegramCrmApi.deleteTag(tag.id),
    onSuccess: () => {
      client.setQueryData<CrmTagSummary[]>(telegramCrmKeys.tags(), (tags) => tags?.filter(({ id }) => id !== tag.id));
      for (const key of [telegramCrmKeys.tags(), telegramCrmKeys.inboxFacets(), telegramCrmKeys.contactLists(),
        telegramCrmKeys.contactDetails(), telegramCrmKeys.inboxConversations(), telegramCrmKeys.inboxLists(), telegramCrmKeys.settings()]) {
        void client.invalidateQueries({ queryKey: key });
      }
      onDeleted?.();
      onClose();
    },
  });
  return <ConfirmDeleteModal open entityName={crmTagDisplayName(tag)}
    label="Удалить тег" description="Тег будет удалён у всех клиентов рабочего пространства."
    onConfirm={() => deletion.mutate()} onClose={onClose} autoCloseOnConfirm={false}
    pending={deletion.isPending} error={deletion.isError ? "Не удалось удалить тег. Попробуйте ещё раз." : undefined} />;
}

function CrmTagCreation({ request, onClose }: { request: Creation; onClose: () => void }) {
  const existing = request.edit;
  const initialName = existing ? crmTagDisplayName(existing) : request.name ?? "";
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState<string | null>(existing ? existing.color : colors[0][1]);
  const [emoji, setEmoji] = useState<string | null>(
    existing?.emojiPresentation?.type === "unicode" ? existing.emojiPresentation.value : null,
  );
  const palette = existing?.color && !colors.some(([, value]) => value === existing.color)
    ? [...colors, ["Текущий цвет", existing.color] as const]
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
    onSuccess: () => { pushToast(existing ? "Тег сохранён" : "Тег создан", "success"); onClose(); },
  });
  const nameConflict = isAxiosError<{ message?: string }>(create.error)
    && create.error.response?.status === 409
    && create.error.response.data?.message === "A tag with this name already exists";
  return <Modal open title={existing ? "Редактировать тег" : "Создать тег"} size="sm" loading={create.isPending} onClose={onClose}
    footer={<div className="flex justify-end"><Button type="submit" form="crm-tag-form" loading={create.isPending} disabled={!name.trim() || create.isPending}>{existing ? "Сохранить тег" : "Создать тег"}</Button></div>}>
    <form id="crm-tag-form" className="space-y-4" onSubmit={(event) => {
      event.preventDefault();
      if (name.trim() && !create.isPending) create.mutate();
    }}>
      <label className="block text-sm">Название<Input value={name} onChange={(event) => setName(event.target.value)} maxLength={48} disabled={create.isPending} /></label>
      <fieldset disabled={create.isPending}>
        <legend className="mb-2 text-sm">Цвет</legend>
        <div className="flex flex-wrap gap-2">
          {palette.map(([label, value]) => <button type="button" key={value} aria-label={label} title={label}
            aria-pressed={color === value} onClick={() => setColor(value)}
            className="size-7 rounded-full ring-offset-2 ring-offset-neutral-950 focus-visible:ring-2 aria-pressed:ring-2"
            style={{ backgroundColor: value }} />)}
        </div>
      </fieldset>
      <IconPicker buttonLabel="Выбрать эмодзи" allowImages={false} disabled={create.isPending}
        icon={emoji ? { type: "unicode", value: emoji } : null} onEmojiChange={setEmoji} onChange={() => undefined} />
      {create.isError && <p role="alert" className="text-sm text-rose-300">{nameConflict
        ? "Тег с таким названием уже есть в этом рабочем пространстве."
        : "Не удалось сохранить тег. Попробуйте ещё раз."}</p>}
    </form>
  </Modal>;
}
