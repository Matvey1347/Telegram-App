"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CrmContact, CrmTagSummary } from "@telegram-system/shared";
import { Button, Checkbox, ErrorState } from "@/components/ui/primitives";
import { setCrmConversationTags } from "@/lib/features/growth/crm-inbox-api";
import { patchInboxConversation } from "@/lib/features/growth/crm-inbox-cache";
import { applyOptimisticTags, beginInboxOptimistic, rollbackInbox, tagFields } from "@/lib/features/growth/crm-inbox-optimistic";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import {
  patchCrmContactCaches,
  telegramCrmKeys,
} from "@/lib/features/growth/telegram-crm-query";
import { CrmTagIcon, crmTagDisplayName, isCrmLocalTag } from "./crm-tag-presentation";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useCrmTagCreation } from "./crm-tag-creation";
import { CrmTagMultiSelect } from "./crm-tag-multi-select";
import { useUiText } from "@/i18n/ui-text";

export function CrmContactTagsEditor({
  contact,
  canEdit,
  inline = false,
  hideLabel = false,
  conversationId,
  inboxConversationId,
}: {
  contact: Pick<CrmContact, "id"> & {
    tags: CrmTagSummary[];
  };
  canEdit: boolean;
  inline?: boolean;
  /** The place around it already says "Tags". */
  hideLabel?: boolean;
  conversationId?: string;
  /** Inbox dialog whose cached tags mirror this contact's edits while the request is in flight. */
  inboxConversationId?: string;
}) {
  const tx = useUiText();
  const t = useCrmSalesCopy();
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
  const optimisticId = conversationId ?? inboxConversationId;
  const save = useMutation({
    mutationFn: (ids: string[]) => {
      const audienceIds = [...(tags.data ?? []), ...assignedTags].filter((tag) =>
        Boolean(tag.audienceKey) || (!tag.systemKey && ["внут", "внеш"].includes(tag.name.toLowerCase())),
      ).map((tag) => tag.id);
      const audienceSelectionChanged = audienceIds.some((id) => ids.includes(id) !== selected.includes(id));
      return conversationId ? setCrmConversationTags(conversationId, ids, audienceSelectionChanged) : telegramCrmApi.setContactTags(contact.id, [
        ...ids,
        ...assignedTags.filter((tag) => tag.assignmentMode === "MANUAL" && !isCrmLocalTag(tag)).map((tag) => tag.id),
      ], audienceSelectionChanged);
    },
    onMutate: async (ids) => {
      if (!optimisticId) return undefined;
      const snapshot = await beginInboxOptimistic(queryClient, optimisticId);
      const known = new Map([...(tags.data ?? []), ...assignedTags].map((tag) => [tag.id, tag]));
      applyOptimisticTags(queryClient, optimisticId, ids.flatMap((id) => known.get(id) ?? []), new Set([...(tags.data ?? []), ...assignedTags].filter(isCrmLocalTag).map(({ id }) => id)));
      return { snapshot };
    },
    onError: (_error, _ids, context) => rollbackInbox(queryClient, context?.snapshot, tagFields),
    onSuccess: (assigned) => {
      setConfirmed({ previous: contact.tags, tags: assigned });
      if (conversationId) patchInboxConversation(queryClient, conversationId, { tags: assigned });
      else {
        patchCrmContactCaches(queryClient, { id: contact.id, tags: assigned });
        if (inboxConversationId) patchInboxConversation(queryClient, inboxConversationId, { tags: assigned.filter((tag) => !tag.systemKey) });
      }
      if (!conversationId) void queryClient.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() });
      void queryClient.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
      if (!conversationId) void queryClient.invalidateQueries({ queryKey: telegramCrmKeys.contactLists() });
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
      {inline && !hideLabel && <p className="text-sm font-medium text-neutral-200">{conversationId ? t("crmClients.tags.chat") : t("crmClients.tags.client")}</p>}
      {inline && tags.isPending && !options.length && <p role="status" className="text-sm text-neutral-400">{t("crmClients.tags.loading")}</p>}
      {inline && tags.isSuccess && !options.length && <p className="text-sm text-neutral-400">{t("crmClients.tags.empty")}</p>}
      {inline ? options.map((tag) => <label key={tag.id} className="flex min-h-9 items-center gap-2 text-sm text-neutral-200">
        <Checkbox checked={value.includes(tag.id)} disabled={disabled}
          onChange={(event) => save.mutate(event.target.checked ? [...value, tag.id] : value.filter((id) => id !== tag.id))} />
        <CrmTagIcon tag={tag} />
        {crmTagDisplayName(tag, tx)}
      </label>) : <CrmTagMultiSelect
        value={value}
        onChange={(ids) => save.mutate(ids)}
        disabled={disabled}
        tags={options}
        createOptionLabel={() => t("crmClients.tags.add")}
        onCreateOption={canEdit && create ? createAndAssign : undefined}
      />}
      {canEdit && inline && create && <Button onClick={() => createAndAssign()}>{t("crmClients.tags.add")}</Button>}
      {tags.isError && <ErrorState text={t("crmClients.tags.loadFailed")} onRetry={() => void tags.refetch()} />}
      {save.isError && <ErrorState text={t("crmClients.tags.saveFailed")} onRetry={() => save.mutate(save.variables!)} />}
    </div>
  );
}
