"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrmContact, CrmTagSummary } from "@telegram-system/shared";
import { Button, ErrorState } from "@/components/ui/primitives";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import {
  patchCrmContactCaches,
  telegramCrmKeys,
} from "@/lib/features/growth/telegram-crm-query";
import { CrmTagIcon, crmTagDisplayName, isCrmLocalTag } from "./crm-tag-presentation";
import { useCrmTagCreation } from "./crm-tag-creation";
import { CrmTagMultiSelect } from "./crm-tag-multi-select";

export function CrmContactTagsEditor({
  contact,
  canEdit,
  inline = false,
}: {
  contact: Pick<CrmContact, "id"> & {
    tags: CrmTagSummary[];
  };
  canEdit: boolean;
  inline?: boolean;
}) {
  const queryClient = useQueryClient();
  const create = useCrmTagCreation();
  const tags = useQuery({
    queryKey: telegramCrmKeys.tags(),
    queryFn: ({ signal }) => telegramCrmApi.listTags(signal),
    staleTime: 5 * 60_000,
  });
  const [confirmed, setConfirmed] = useState<{ previous: CrmTagSummary[]; tags: CrmTagSummary[] } | null>(null);
  const assignedTags = confirmed?.previous === contact.tags ? confirmed.tags : contact.tags;
  const selected = assignedTags.filter(isCrmLocalTag).map((tag) => tag.id);
  const save = useMutation({
    mutationFn: (ids: string[]) => telegramCrmApi.setContactTags(contact.id, [
      ...ids,
      ...assignedTags.filter((tag) => tag.assignmentMode === "MANUAL" && !isCrmLocalTag(tag)).map((tag) => tag.id),
    ]),
    onSuccess: (assigned) => {
      setConfirmed({ previous: contact.tags, tags: assigned });
      patchCrmContactCaches(queryClient, { id: contact.id, tags: assigned });
      void queryClient.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() });
      void queryClient.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
      void queryClient.invalidateQueries({
        queryKey: telegramCrmKeys.contactLists(),
      });
    },
  });
  const createAndAssign = (name?: string) => create?.({
    name,
    onCreated: (tag) => save.mutateAsync([...new Set([...selected, tag.id])]),
  });
  const options = (tags.data ?? contact.tags).filter(isCrmLocalTag);
  const value = save.isPending ? save.variables : selected;
  const disabled = !canEdit || save.isPending;
  return (
    <div className="space-y-2">
      {inline && <p className="text-sm font-medium text-neutral-200">Теги клиента</p>}
      {inline && tags.isPending && !options.length && <p role="status" className="text-sm text-neutral-400">Загружаем теги…</p>}
      {inline && tags.isSuccess && !options.length && <p className="text-sm text-neutral-400">Нет доступных тегов.</p>}
      {inline ? options.map((tag) => <label key={tag.id} className="flex min-h-9 items-center gap-2 text-sm text-neutral-200">
        <input type="checkbox" checked={value.includes(tag.id)} disabled={disabled}
          onChange={(event) => save.mutate(event.target.checked ? [...value, tag.id] : value.filter((id) => id !== tag.id))} />
        <CrmTagIcon tag={tag} />
        {crmTagDisplayName(tag)}
      </label>) : <CrmTagMultiSelect
        value={value}
        onChange={(ids) => save.mutate(ids)}
        disabled={disabled}
        tags={options}
        createOptionLabel={() => "Добавить тег"}
        onCreateOption={canEdit && create ? createAndAssign : undefined}
      />}
      {canEdit && inline && create && <Button variant="secondary" onClick={() => createAndAssign()}>Добавить тег</Button>}
      {tags.isError && <ErrorState text="Не удалось загрузить теги" onRetry={() => void tags.refetch()} />}
      {save.isError && <ErrorState text="Не удалось изменить теги" onRetry={() => save.mutate(save.variables!)} />}
    </div>
  );
}
