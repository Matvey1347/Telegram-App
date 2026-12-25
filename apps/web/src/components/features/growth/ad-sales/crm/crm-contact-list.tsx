"use client";

import { useDeferredValue, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAppPathname } from "@/hooks/use-app-pathname";
import { Download } from "lucide-react";
import {
  useQuery,
} from "@tanstack/react-query";
import type {
  CrmContactListItem,
  CrmContactSegment,
} from "@telegram-system/shared";
import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  MultiSelect,
  Select,
} from "@/components/ui/primitives";
import { authApi, workspaceMembersApi } from "@/lib/api";
import { authKeys, memberKeys } from "@/lib/query-keys";
import {
  telegramCrmApi,
  type CrmContactsParams,
} from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useCrmTagCreation } from "./crm-tag-creation";
import { crmPermissions } from "./crm-permissions";
import {
  CrmContactActionModal,
  type CrmContactAction,
} from "./crm-contact-action-modal";
import { CrmContactCard } from "./crm-contact-card";
import { CrmStatusBoard } from "./crm-status-board";
import {
  crmContactChatPreview,
  type CrmContactChatPreview,
} from "./crm-contact-chat-preview";
import {
  CrmContactsSkeleton,
  CrmMinimizedChatLauncher,
} from "./crm-contact-card-support";
import {
  CrmTagIcon,
  crmTagDisplayName,
  crmTagColorStyle,
  isCrmLocalTag,
} from "./crm-tag-presentation";

import { useFinanceDisplay } from "@/providers/finance-display-provider";
import type { CrmContactFiltersV2Props } from "./v2/crm-contact-filters-v2";
import { useUiText } from "@/i18n/ui-text";

export { CrmContactCard } from "./crm-contact-card";

export function CrmContactList({
  initialContactId,
  initialConversationId,
  view = "board",
  renderFilters,
}: {
  initialContactId?: string;
  initialConversationId?: string;
  view?: "board" | "cards";
  /** v2 draws its own filters over the same state; classic keeps the toolbar below. */
  renderFilters?: (props: CrmContactFiltersV2Props) => React.ReactNode;
} = {}) {
  const tx = useUiText();
  const t = useCrmSalesCopy();
  const router = useRouter();
  const pathname = useAppPathname();
  const searchParams = useSearchParams();
  const [deepInfoOpen,setDeepInfoOpen] = useState(!!initialContactId && !initialConversationId);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [segment, setSegment] = useState<CrmContactSegment>("ALL");
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [localSelectedAction, setLocalSelectedAction] = useState<{
    contact: CrmContactListItem;
    action: CrmContactAction;
  } | null>(null);
  const persistedContactId =
    searchParams.get("crmContact") ?? (initialConversationId ? initialContactId : null) ?? null;
  const [openChatIds, setOpenChatIds] = useState<string[]>(() => {
    const stored =
      searchParams.get("crmChats")?.split(",").filter(Boolean) ?? [];
    return stored.length
      ? stored
      : persistedContactId
        ? [persistedContactId]
        : [];
  });
  const [chatPreviews, setChatPreviews] = useState<
    Record<string, CrmContactChatPreview>
  >({});
  const [activeChatId, setActiveChatId] = useState<string | null>(() =>
    initialConversationId || searchParams.get("crmAction") === "conversations"
      ? persistedContactId
      : null,
  );
  const [chatMinimized, setChatMinimized] = useState(
    () =>
      openChatIds.length > 0 &&
      searchParams.get("crmAction") !== "conversations",
  );

  const persistChats = (ids: string[], active: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (ids.length && !(ids.length === 1 && active === ids[0]))
      next.set("crmChats", ids.join(","));
    else next.delete("crmChats");
    if (active) {
      next.set("crmContact", active);
      next.set("crmAction", "conversations");
    } else {
      next.delete("crmContact");
      next.delete("crmAction");
    }
    router.replace(next.size ? `${pathname}?${next.toString()}` : pathname, {
      scroll: false,
    });
  };
  const openAction = (
    contact: CrmContactListItem,
    action: CrmContactAction,
  ) => {
    if (action !== "conversations") {
      setLocalSelectedAction({ contact, action });
      return;
    }
    const nextIds = openChatIds.includes(contact.id)
      ? openChatIds
      : [...openChatIds, contact.id];
    setChatPreviews((current) => ({
      ...current,
      [contact.id]: crmContactChatPreview(contact),
    }));
    setOpenChatIds(nextIds);
    setActiveChatId(contact.id);
    setChatMinimized(false);
    persistChats(nextIds, contact.id);
  };
  const closeChat = (contactId: string) => {
    const nextIds = openChatIds.filter((id) => id !== contactId);
    const nextActive = nextIds.at(-1) ?? null;
    setOpenChatIds(nextIds);
    setActiveChatId(nextActive);
    if (!nextActive) setChatMinimized(false);
    persistChats(nextIds, nextActive);
  };
  const minimizeChats = () => {
    setChatMinimized(true);
    persistChats(openChatIds, null);
  };
  const restoreChats = () => {
    const nextActive = activeChatId ?? openChatIds.at(-1) ?? null;
    if (!nextActive) return;
    setActiveChatId(nextActive);
    setChatMinimized(false);
    persistChats(openChatIds, nextActive);
  };

  const me = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    staleTime: 5 * 60_000,
  });
  const members = useQuery({
    queryKey: memberKeys.membersSelect(),
    queryFn: workspaceMembersApi.select,
    staleTime: 5 * 60_000,
  });
  const permissions = crmPermissions(me.data?.workspace.access);
  const createTag = useCrmTagCreation();
  const currentMemberId = members.data?.find(
    (member) => member.isCurrentUser,
  )?.id;
  const { currency } = useFinanceDisplay();
  const displayCurrency = currency ?? me.data?.workspace.primaryCurrency;
  const params = useMemo<CrmContactsParams>(
    () => ({
      page: 1,
      pageSize: 100,
      displayCurrency,
      search: deferredSearch || undefined,
      archived: false,
      tagIds: tagIds.length ? tagIds : undefined,
      ...(segment === "ALL" ? {} : { segment }),
    }),
    [deferredSearch, displayCurrency, segment, tagIds],
  );
  const query = useQuery({
    queryKey: telegramCrmKeys.contactList(params),
    queryFn: async ({ signal }) => {
      const first = await telegramCrmApi.listContacts(params, signal);
      const contacts = new Map(first.items.map((contact) => [contact.id, contact]));
      for (let page = 2; page <= first.pagination.totalPages; page += 1) {
        const next = await telegramCrmApi.listContacts({ ...params, page }, signal);
        for (const contact of next.items) contacts.set(contact.id, contact);
        if (page >= next.pagination.totalPages) break;
      }
      return { ...first, items: [...contacts.values()] };
    },
    staleTime: 60_000,
  });
  // Warm this tiny catalog while the list is visible. The Tags modal can then
  // open from the card's already-loaded tags without a loading screen.
  useQuery({
    queryKey: telegramCrmKeys.tags(),
    queryFn: ({ signal }) => telegramCrmApi.listTags(signal),
    staleTime: 5 * 60_000,
  });
  const visibleChatPreviews = useMemo(() => {
    const result = { ...chatPreviews };
    for (const contact of query.data?.items ?? []) {
      if (openChatIds.includes(contact.id)) {
        result[contact.id] = crmContactChatPreview(contact);
      }
    }
    return result;
  }, [chatPreviews, openChatIds, query.data?.items]);
  // Keep previous data for pagination, but make a tag-filter transition
  // explicit: old cards must not look like they match the newly chosen tag.
  const showContactsSkeleton =
    query.isLoading ||
    ((tagIds.length > 0 || segment !== "ALL") && query.isFetching);
  const downloadExport = async () => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const contacts = await telegramCrmApi.exportContacts(segment);
      const blob = new Blob([JSON.stringify(contacts, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `crm-clients-${segment.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      setExportError(t("crmClients.export.failed"));
    } finally {
      setExporting(false);
    }
  };

  const tagFilter = (
    <MultiSelect
      fitMenuContent
      value={tagIds}
      onChange={(value) => {
        setTagIds(value);
      }}
      options={(query.data?.availableTags ?? []).filter(isCrmLocalTag).map((facet) => {
        return {
          value: facet.id,
          label: `${crmTagDisplayName(facet, tx)} (${facet.contactCount})`,
          selectedLabel: crmTagDisplayName(facet, tx),
          editLabel: t("crmClients.tags.edit", { name: crmTagDisplayName(facet, tx) }),
          deleteLabel: t("crmClients.tags.delete", { name: crmTagDisplayName(facet, tx) }),
          badgeClassName: "rounded-full border px-1.5 py-0.5",
          badgeStyle: crmTagColorStyle(facet),
          icon: <CrmTagIcon tag={facet} />,
        };
      })}
      allowEmptyCreate
      createOptionLabel={() => t("crmClients.tags.add")}
      onCreateOption={createTag && (permissions.canEditAll || permissions.canEditOwn) ? (name) => createTag({ name }) : undefined}
      onEditOption={createTag && permissions.canEditAll ? (id) => {
        const tag = query.data?.availableTags.find((option) => option.id === id);
        if (tag && isCrmLocalTag(tag)) createTag({ edit: tag });
      } : undefined}
      onDeleteOption={createTag && permissions.canEditAll ? (id) => {
        const tag = query.data?.availableTags.find((option) => option.id === id);
        if (tag && isCrmLocalTag(tag)) createTag({ remove: tag, onDeleted: () => setTagIds((current) => current.filter((value) => value !== id)) });
      } : undefined}
      placeholder={t("crmClients.filters.tags")}
      searchPlaceholder={t("crmClients.filters.searchTags")}
      className="min-w-0 flex-1"
    />
  );
  const exportButton = (
    <Button
      type="button"
      variant="secondary"
      onClick={() => void downloadExport()}
      disabled={exporting}
      aria-busy={exporting}
      aria-label={t("crmClients.export.label")}
    >
      <Download size={15} />
      {exporting ? t("crmClients.export.pending") : t("crmClients.export.action")}
    </Button>
  );

  return (
    <section>
      {renderFilters ? renderFilters({
        total: query.data ? (query.data.counts?.tagged ?? 0) + (query.data.counts?.untagged ?? 0) : undefined,
        search, onSearch: setSearch,
        segment, onSegment: setSegment,
        tagFilter, exportButton,
        tags: (query.data?.availableTags ?? []).filter((tag) => tagIds.includes(tag.id)).map((tag) => ({ id: tag.id, name: crmTagDisplayName(tag, tx) })),
        onRemoveTag: (id) => setTagIds((current) => current.filter((value) => value !== id)),
      }) : (
        <div className="mb-4 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-neutral-300">
              {query.data
                ? t("crmClients.counts", {
                    total: (query.data.counts?.tagged ?? 0) + (query.data.counts?.untagged ?? 0),
                    tagged: query.data.counts?.tagged ?? 0,
                    untagged: query.data.counts?.untagged ?? 0,
                  })
                : t("crmClients.countsPending")}
            </p>
          </div>
          <div className="flex w-full shrink-0 flex-col gap-2 sm:flex-row lg:max-w-2xl">
            <Select
              value={segment}
              onChange={(event) => {
                setSegment(event.target.value as CrmContactSegment);
              }}
              aria-label={t("crmClients.filters.segment")}
              className="min-w-44"
            >
              <option value="ALL">{t("crmClients.segment.all")}</option>
              <option value="TAGGED">{t("crmClients.segment.tagged")}</option>
              <option value="UNTAGGED">{t("crmClients.segment.untagged")}</option>
            </Select>
            {tagFilter}
            <Input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
              placeholder={t("crmClients.filters.search")}
              aria-label={t("crmClients.filters.search")}
              className="min-w-0 flex-1"
            />
            {exportButton}
          </div>
        </div>
      )}
      {exportError ? <p className="mb-3 text-sm text-rose-300">{exportError}</p> : null}
      {showContactsSkeleton ? <CrmContactsSkeleton count={12} /> : null}
      {query.error && !query.data && <ErrorState text={t("crmClients.list.failed")} onRetry={() => void query.refetch()} />}
      {!showContactsSkeleton && !query.error && !query.data?.items.length ? (
        <EmptyState text={t("crmClients.list.empty")} />
      ) : null}
      {!showContactsSkeleton && query.data?.items.length ? (
        <div aria-label={t("crmClients.list.label")}>
          <CrmStatusBoard view={view} contacts={query.data.items} canSend={permissions.canSendManual} renderCard={(contact, moveStatus) => {
              const canEdit =
                !contact.isUnassignedClient &&
                (permissions.canEditAll ||
                  (permissions.canEditOwn &&
                    currentMemberId === contact.ownerMemberId));
              return (
                <CrmContactCard
                  key={contact.id}
                  contact={contact}
                  canViewSales={permissions.canViewSales}
                  canEdit={Boolean(canEdit)}
                  onMoveStatus={moveStatus}
                  onAction={(action) => openAction(contact, action)}
                />
              );
          }} canMove={(contact) => !contact.isUnassignedClient && (permissions.canEditAll || (permissions.canEditOwn && currentMemberId === contact.ownerMemberId))} />
        </div>
      ) : null}
      {deepInfoOpen && initialContactId ? <CrmContactActionModal contactId={initialContactId} action="info" onClose={()=>setDeepInfoOpen(false)}/> : null}
      {localSelectedAction ? (
        <CrmContactActionModal
          contactId={localSelectedAction.contact.id}
          action={localSelectedAction.action}
          initialContact={localSelectedAction.contact}
          onClose={() => setLocalSelectedAction(null)}
        />
      ) : null}
      {activeChatId && !chatMinimized ? (
        <CrmContactActionModal
          contactId={activeChatId}
          action="conversations"
          chatContactIds={openChatIds}
          chatPreviews={visibleChatPreviews}
          initialConversationId={
            activeChatId === initialContactId
              ? initialConversationId
              : undefined
          }
          onSelectChat={(contactId) => {
            setActiveChatId(contactId);
            persistChats(openChatIds, contactId);
          }}
          onMinimize={minimizeChats}
          onClose={() => closeChat(activeChatId)}
        />
      ) : null}
      {openChatIds.length && chatMinimized ? (
        <CrmMinimizedChatLauncher
          count={openChatIds.length}
          onRestore={restoreChats}
        />
      ) : null}
    </section>
  );
}
