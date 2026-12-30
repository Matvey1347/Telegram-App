"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { Archive, ChevronRight, ChevronLeft, Inbox, Mail, Search } from "lucide-react";
import type { CrmBoardStatus, CrmInboxConversationItem } from "@telegram-system/shared";
import { ChatShell } from "@/components/chat/chat-shell";
import { ChatDetailsPanel } from "@/components/chat/chat-details-panel";
import { useChatDetailsMobile } from "@/components/chat/use-chat-details-mobile";
import { ConversationList } from "@/components/chat/conversation-list";
import { CustomSelect, ErrorState, Input, Modal, Tooltip } from "@/components/ui/primitives";
import Link from "@/components/navigation/link";
import { CrmDeleteConversationDialog } from "./crm-delete-conversation-dialog";
import { CrmConversationMenu } from "./crm-conversation-menu";
import { CrmClientLinks } from "./crm-client-links";
import { useCrmConversationArchive } from "./use-crm-conversation-archive";
import { authApi } from "@/lib/api";
import { authKeys } from "@/lib/query-keys";
import { useCrmChatSelection } from "./use-crm-chat-selection";
import { CrmBulkBar } from "./crm-bulk-bar";
import { CrmBulkEditActions } from "./crm-bulk-edit-actions";
import { CrmBulkDeleteDialog } from "./crm-bulk-delete-dialog";
import type { ConversationSwipeActions } from "@/components/chat/conversation-swipe-row";
import { CrmInboxPreview } from "./crm-inbox-preview";
import { crmStatusTone } from "./crm-status-presentation";
import { useCrmStatusColumns } from "./use-crm-status-columns";
import { keepDesign } from "@/lib/new-design-url";
import { crmMessagesOptions, reconcileDeletedConversation } from "@/lib/features/growth/crm-chat-cache";
import { getCrmInboxFacets } from "@/lib/features/growth/crm-inbox-api";
import { useCrmInboxConversations } from "@/lib/features/growth/use-crm-inbox-conversations";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { crmConversationTitle, toChatConversation } from "./crm-chat-adapter";
import { CrmInboxConversation } from "./crm-inbox-conversation";
import { CrmInboxDetails } from "./crm-inbox-details";
import { CrmInboxDetailsV2 } from "./v2/crm-inbox-details-v2";
import { useCrmTagCreation } from "./crm-tag-creation";
import { CrmTagIcon, crmTagDisplayName, isCrmLocalTag } from "./crm-tag-presentation";
import { useInboxViewport } from "./use-inbox-viewport";
import { CrmSavedMessages } from "./crm-saved-messages";
import { CrmSuccessNotice } from "./crm-success-notice";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { CRM_UNSORTED_STATUS, CrmInboxFoldersV2, crmInboxFolders } from "./v2/crm-inbox-folders-v2";
import { CrmInboxArchiveV2, CrmInboxHeaderV2, crmHeadIconButton } from "./v2/crm-inbox-header-v2";
import styles from "./crm-inbox.module.css";
import { useUiText } from "@/i18n/ui-text";
import { resolveCrmInboxView } from "./crm-inbox-view";

/** The classic design stays exactly as it was: its empty right side is English in any language. */

export function CrmInbox({ canManage, canSendManual, canViewSales = false, canEditOwn = false, currentMemberId, conversationId, peerId, regionalControls }: {
  canManage: boolean;
  canSendManual: boolean;
  canViewSales?: boolean;
  canEditOwn?: boolean;
  currentMemberId?: string;
  conversationId: string | null;
  peerId: string | null;
  regionalControls?: React.ReactNode;
}) {
  const tx = useUiText();
  const v2 = useIsV2();
  const createTag = useCrmTagCreation();
  const t = useCrmSalesCopy();
  const client = useQueryClient();
  const searchParams = useSearchParams();
  const [unread, setUnread] = useState(false);
  const [archived, setArchived] = useState(false);
  const [status, setStatus] = useState<CrmBoardStatus | undefined>();
  const [tagId, setTagId] = useState("");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; snapshot: CrmInboxConversationItem; submenu?: "status" } | null>(null);
  const [channelTarget, setChannelTarget] = useState<{ id: string; name: string } | null>(null);
  const archive = useCrmConversationArchive();
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const [deletionNotice, setDeletionNotice] = useState<number | null>(null);
  useEffect(() => {
    if (!deletionNotice) return;
    const timer = window.setTimeout(() => setDeletionNotice(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [deletionNotice]);
  const [bulkChats, setBulkChats] = useState<Array<{ id: string; title: string; hidden?: boolean }> | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const facets = useQuery({ queryKey: telegramCrmKeys.inboxFacets(), queryFn: ({ signal }) => getCrmInboxFacets(signal), staleTime: 60_000 });
  const fallbackTags = useQuery({
    queryKey: telegramCrmKeys.tags(),
    queryFn: ({ signal }) => telegramCrmApi.listTags(signal),
    enabled: facets.isError,
    staleTime: 60_000,
  });
  const tagOptions = facets.data?.tags ?? fallbackTags.data?.filter(isCrmLocalTag) ?? [];
  const columns = useCrmStatusColumns();
  const dueAt = facets.data?.nextStatusAt;
  useEffect(() => {
    if (!dueAt) return;
    const timer = window.setTimeout(() => {
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxFacets() });
      void client.invalidateQueries({ queryKey: telegramCrmKeys.inboxConversations() });
    }, Math.max(0, Date.parse(dueAt) - Date.now()) + 50);
    return () => window.clearTimeout(timer);
  }, [client, dueAt]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const viewport = useInboxViewport(Boolean(conversationId));
  // Only entries created here use history.back; deep links return directly to the list.
  const navigated = useRef(false);
  const detailNavigated = useRef(false);
  const mobileDetails = useChatDetailsMobile();
  const detailsParam = searchParams.get("details");
  const detailsOpen = Boolean(conversationId && (detailsParam === "1" || (!mobileDetails && detailsParam !== "0")));
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const params = useMemo(() => ({
    filter: archived ? "ARCHIVED" as const : unread ? "UNREAD" as const : "ALL" as const,
    search: debouncedSearch || undefined,
    // Archive, Unread, search and All look across every status.
    clientStatus: !v2 ? status : archived || unread || debouncedSearch || !status || status === CRM_UNSORTED_STATUS ? undefined : status,
    tagId: tagId || undefined,
    limit: 100,
  }), [v2, status, tagId, debouncedSearch, unread, archived]);
  const me = useQuery({ queryKey: authKeys.me(), queryFn: authApi.me, staleTime: 5 * 60_000 });
  const workspaceId = me.data?.workspace.id;
  const [viewLoaded, setViewLoaded] = useState(false);
  const loadedWorkspace = useRef<string | null>(null);
  const skipViewSave = useRef(false);
  const routeSearch = searchParams.toString();
  useEffect(() => {
    if (!workspaceId || !facets.data) return;
    const key = `crm-inbox-view:${encodeURIComponent(workspaceId)}`;
    let stored: unknown;
    try { stored = JSON.parse(window.localStorage.getItem(key) ?? "null"); } catch { stored = undefined; }
    const defaultStatus = v2 ? CRM_UNSORTED_STATUS : "";
    const statuses = [...(v2 ? [] : [""]), ...columns.map(({ key: statusKey }) => statusKey)];
    const view = resolveCrmInboxView(stored, new URLSearchParams(routeSearch), statuses, defaultStatus);
    window.localStorage.setItem(key, JSON.stringify(view));
    skipViewSave.current = true;
    loadedWorkspace.current = workspaceId;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the persisted view after workspace and facets are known.
    setStatus(view.status ? view.status as CrmBoardStatus : undefined);
    setTagId(view.tagId);
    setUnread(view.unread);
    setArchived(view.archived);
    setSearch(view.search);
    setViewLoaded(true);
  }, [columns, facets.data, routeSearch, workspaceId]);
  useEffect(() => {
    if (!workspaceId || !viewLoaded || loadedWorkspace.current !== workspaceId) return;
    if (skipViewSave.current) { skipViewSave.current = false; return; }
    const key = `crm-inbox-view:${encodeURIComponent(workspaceId)}`;
    window.localStorage.setItem(key, JSON.stringify({
      status: status ?? (v2 ? CRM_UNSORTED_STATUS : ""),
      tagId,
      unread,
      archived,
      search: search.trim(),
    }));
  }, [archived, search, status, tagId, unread, v2, viewLoaded, workspaceId]);
  // v2: the choice survives folders, filters and search, so chats from several statuses get one action.
  const selection = useCrmChatSelection(`${me.data?.workspace.id ?? ""}|${v2 ? archived : JSON.stringify(params)}`);
  const [chosen, setChosen] = useState<ReadonlyMap<string, CrmInboxConversationItem>>(() => new Map());
  // v2 lists are always one status or a search, so the server pages them.
  const loadAll = !v2 && !archived && !unread && !status && !tagId && !debouncedSearch;
  const list = useCrmInboxConversations(params, loadAll);
  const items = useMemo(() => {
    const unique = new Map((list.data?.pages.flatMap((page) => page.items) ?? []).map((item) => [item.id, item]));
    return [...unique.values()].sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "") || b.id.localeCompare(a.id));
  }, [list.data]);
  const [applying, setApplying] = useState(false);
  const selectedItems = useMemo(() => [...selection.ids].flatMap((id) => items.find((item) => item.id === id) ?? (v2 ? chosen.get(id) : undefined) ?? []), [v2, items, chosen, selection.ids]);
  /** Keeps a chosen chat's data for when its folder is no longer the open list. */
  const choose = (pick: (id: string) => void) => (id: string) => {
    if (applying) return;
    const item = items.find((candidate) => candidate.id === id);
    if (item) setChosen((current) => new Map(current).set(id, item));
    pick(id);
  };
  const chatItems = useMemo(() => items.map((item) => toChatConversation(item, columns, tx)), [items, columns, tx]);
  const detail = useQuery({
    queryKey: telegramCrmKeys.conversationDetail(conversationId ?? "none"),
    queryFn: ({ signal }) => telegramCrmApi.getConversation(conversationId!, signal),
    enabled: Boolean(conversationId && detailsOpen), staleTime: 60_000,
  });
  const select = (id: string) => {
    if (id === conversationId) return;
    void client.prefetchInfiniteQuery(crmMessagesOptions(id));
    void client.prefetchQuery({ queryKey: telegramCrmKeys.conversationDetail(id),
      queryFn: ({ signal }) => telegramCrmApi.getConversation(id, signal), staleTime: 60_000 });
    if (!conversationId) navigated.current = true;
    detailNavigated.current = false;
    // Replacing subsequent selections makes one browser Back return to the list.
    const href = `/ad-sales/inbox?conversationId=${encodeURIComponent(id)}`;
    if (conversationId) window.history.replaceState(null, "", keepDesign(href));
    else window.history.pushState(null, "", keepDesign(href));
  };
  const closeDetails = () => {
    if (detailNavigated.current) { detailNavigated.current = false; window.history.back(); }
    else {
      detailNavigated.current = false;
      window.history.replaceState(null, "", keepDesign(`/ad-sales/inbox?conversationId=${encodeURIComponent(conversationId!)}${mobileDetails ? "" : "&details=0"}`));
    }
  };
  const openDetails = () => {
    if (!conversationId) return;
    if (detailsOpen) { closeDetails(); return; }
    const base = `/ad-sales/inbox?conversationId=${encodeURIComponent(conversationId)}`;
    if (mobileDetails) {
      window.history.replaceState(null, "", keepDesign(`${base}&details=0`));
      detailNavigated.current = true;
      window.history.pushState(null, "", keepDesign(`${base}&details=1`));
    } else {
      window.history.replaceState(null, "", keepDesign(`${base}&details=1`));
    }
  };
  const back = () => {
    if (navigated.current) { navigated.current = false; window.history.back(); }
    else window.history.replaceState(null, "", keepDesign("/ad-sales/inbox"));
  };
  const selectedItem = items.find((item) => item.id === conversationId);
  const previewItem = items.find(({ id }) => id === previewId);
  const previewPeer = previewItem?.peer ?? (previewId === conversationId ? detail.data?.peer : undefined);
  const previewTitle = previewItem ? crmConversationTitle(previewItem) : previewPeer
    ? [previewPeer.firstName, previewPeer.lastName].filter(Boolean).join(" ") || previewPeer.username || "Telegram"
    : undefined;
  const menuItem = items.find(({ id }) => id === menu?.id) ?? menu?.snapshot;
  const canEditItem = (item?: CrmInboxConversationItem) => Boolean(item && (canManage || (canEditOwn && currentMemberId &&
    item.contact?.ownerMemberId === currentMemberId)));
  const canEditMenu = canEditItem(menuItem);
  const swipeActions = (id: string): ConversationSwipeActions | undefined => {
    const item = items.find((candidate) => candidate.id === id);
    if (!item || !canEditItem(item)) return undefined;
    const archivedRow = item.state === "ARCHIVED";
    return {
      archive: { label: t(archivedRow ? "crmInbox.swipe.restore" : "crmInbox.swipe.archive"), restore: archivedRow, onTrigger: () => archive.mutate({ id, archived: archivedRow }) },
      status: archivedRow ? undefined : { label: t("crmInbox.swipe.status"), onTrigger: (point) => setMenu({ id, ...point, snapshot: item, submenu: "status" }) },
      remove: canSendManual ? { label: t("crmInbox.swipe.delete"), onTrigger: () => setDeleteTarget({ id, title: crmConversationTitle(item) }) } : undefined,
    };
  };
  const Details = v2 ? CrmInboxDetailsV2 : CrmInboxDetails;
  const validDetail = detail.data && (!peerId || detail.data.telegramCrmPeerId === peerId);
  const preview = previewId && previewTitle ? <CrmInboxPreview conversationId={previewId} title={previewTitle}
    onClose={() => setPreviewId(null)} onOpen={() => { setPreviewId(null); if (previewId === conversationId) closeDetails(); else select(previewId); }} /> : null;
  const toggleArchived = () => { setArchived(!archived); setUnread(false); if (!v2) setStatus(undefined); setTagId(""); setSearch(""); };
  const tagName = tagId ? tagOptions.map((tag) => ({ id: tag.id, name: crmTagDisplayName(tag, tx) })).find((tag) => tag.id === tagId)?.name ?? t("crmInbox.filter.tag") : undefined;
  const tagSelect = <CustomSelect ariaLabel={tx("Filter by CRM tags")} value={tagId} onChange={setTagId} searchable fitMenuContent
      allowEmptyCreate createOptionLabel={() => tx("Add tag")}
      onCreateOption={createTag && (canManage || canEditOwn) ? (name) => createTag({ name }) : undefined}
      onEditOption={createTag && canManage ? (id) => {
        const tag = tagOptions.find((option) => option.id === id);
        if (tag) createTag({ edit: tag });
      } : undefined}
      onDeleteOption={createTag && canManage ? (id) => {
        const tag = tagOptions.find((option) => option.id === id);
        if (tag) createTag({ remove: tag, onDeleted: () => setTagId((current) => current === id ? "" : current) });
      } : undefined}
      options={[{ value: "", label: tx("Tags"), icon: <CrmTagIcon /> }, ...tagOptions.map((tag) => {
        const name = crmTagDisplayName(tag, tx);
        return {
          value: tag.id,
          label: "count" in tag ? `${name} · ${tag.count}` : name,
          editLabel: tx("Edit tag {name}", { name }),
          deleteLabel: tx("Delete tag {name}", { name }),
          icon: <CrmTagIcon tag={tag} />,
        };
      })]} />;
  return <div ref={viewport} className={styles.inbox} data-selected={Boolean(conversationId)} data-v2={v2 || undefined}>
    {(!v2 || regionalControls) && <div className={styles.toolbar}>
      {!v2 && <div className={styles.statusBar} role="group" aria-label={tx("Client statuses")}>
        {[{ key: undefined, label: "All", compactLabel: "All", Icon: Inbox, iconClass: "" }, ...columns].map(({ key, label, Icon, iconClass, ...option }) => (
          <InboxStatusButton key={key ?? "all"} label={tx(label)}
            compactLabel={"compactLabel" in option ? tx(option.compactLabel) : undefined}
            count={(key ? facets.data?.statuses[key] : facets.data?.total) ?? (facets.isError ? "—" : "…")}
            active={!archived && !unread && status === key} onClick={() => { setStatus(key); setUnread(false); setArchived(false); }}>
            <Icon size={16} aria-hidden className={iconClass} />
          </InboxStatusButton>
        ))}
        <InboxStatusButton label={tx("Unread")} compactLabel={tx("Unread")}
          count={facets.data?.unread ?? (facets.isError ? "—" : "…")}
          active={unread} onClick={() => { setStatus(undefined); setArchived(false); setUnread((active) => !active); }}>
          <Mail size={16} aria-hidden className="text-blue-400" />
        </InboxStatusButton>
      </div>}
      <div className={styles.toolbarActions}>
        {regionalControls}
      </div>
    </div>}
    <ChatShell selected={Boolean(conversationId)} list={<div className={styles.listLayout}>
      <div className={v2 ? styles.v2List : styles.listContent}>
      {v2 ? <>
        <CrmInboxHeaderV2 selecting={selection.active} onToggleSelect={selection.active ? selection.exit : selection.enter} saved={<CrmSavedMessages className={crmHeadIconButton} />}
          search={search} onSearch={setSearch}
          unread={unread} unreadCount={facets.data?.unread} onUnread={() => { setArchived(false); setUnread((active) => !active); }}
          tagName={tagName} onClearTag={() => setTagId("")} tagFilter={tagSelect} />
        <CrmInboxFoldersV2 label={t("crmInbox.folders.label")} folders={crmInboxFolders(t("crmInbox.folders.all"), facets.data?.statuses, facets.data?.total)}
          active={archived || unread || debouncedSearch ? undefined : status ?? CRM_UNSORTED_STATUS}
          onSelect={(key) => { setStatus(key as CrmBoardStatus); setUnread(false); setArchived(false); setSearch(""); setDebouncedSearch(""); }} />
      </> : <>
      <div className={styles.listToolbar}>
        <Link href="/ad-sales" aria-label={tx("Back to clients")} className="hidden size-9 shrink-0 lg:grid place-items-center rounded-lg border border-neutral-800 hover:bg-neutral-800"><ChevronLeft size={18} /></Link>
        <div className="relative min-w-0 flex-1"><Search size={16} className="pointer-events-none absolute left-3 top-3 text-neutral-500" /><Input className="pl-9 max-lg:!text-base" type="search" aria-label={tx("Search chats")} placeholder={tx("Search chats")} maxLength={100} value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <div className={styles.tagFilter}>{tagSelect}</div>
        <CrmSavedMessages />
      </div>
      <div className="mx-3 my-2 flex shrink-0 items-center gap-2">
      <button type="button" className="flex min-h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-neutral-800 px-3 text-sm text-neutral-300 hover:bg-neutral-800"
        aria-expanded={archived} onClick={toggleArchived}>
        {archived ? <ChevronLeft size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
        {archived ? tx("Back to chats") : tx("Archived chats")}
        {!archived && typeof facets.data?.archived === "number" && <span className="text-xs tabular-nums text-neutral-400">{facets.data.archived}</span>}
        {!archived && <ChevronRight size={15} aria-hidden />}
      </button>
      {items.length > 0 && <button type="button" className="min-h-9 shrink-0 rounded-lg border border-neutral-800 px-3 text-sm text-blue-300 hover:bg-neutral-800"
        onClick={selection.active ? selection.exit : selection.enter}>{t(selection.active ? "crmInbox.select.done" : "crmInbox.select.edit")}</button>}
      </div>
      </>}
      <div className={styles.listBody}>
      {selection.active && <p role="status" className="px-4 pb-1 text-xs text-neutral-400">{t("crmInbox.select.count", { count: selection.ids.size })}</p>}
      <ConversationList key={JSON.stringify(params)} items={chatItems} selectedId={conversationId} onSelect={select}
        header={v2 ? <CrmInboxArchiveV2 archived={archived} archivedCount={facets.data?.archived} onArchived={toggleArchived} /> : undefined}
        onContextMenu={(id, point) => {
          const snapshot = items.find((item) => item.id === id);
          if (snapshot) setMenu({ id, ...point, snapshot });
        }} onPreview={setPreviewId} swipeActions={swipeActions} compact dividers
        selection={{ active: selection.active, selectedIds: selection.ids, onToggle: choose(selection.toggle) }}
        loading={list.isLoading} error={list.isError} onRetry={() => {
          if (list.isFetchNextPageError) void list.fetchNextPage({ cancelRefetch: false });
          else void list.refetch();
        }}
        emptyText={tx("No chats match these filters.")} errorText={tx("Could not load chats.")}
        hasMore={!loadAll && list.hasNextPage} loadingMore={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage({ cancelRefetch: false })} />
      {selection.active && <CrmBulkBar selectedCount={selectedItems.length}
        readTargets={(selectedItems.length ? selectedItems : items).filter((item) => item.unreadCount > 0).map((item) => item.id)}
        locked={applying} canDelete={canSendManual && selectedItems.every(canEditItem)}
        onDelete={() => setBulkChats(selectedItems.map((item) => ({ id: item.id, title: crmConversationTitle(item), hidden: v2 && !items.some(({ id }) => id === item.id) })))}>
        {v2 && selectedItems.every(canEditItem) && <CrmBulkEditActions chats={selectedItems} archived={archived} tags={tagOptions} onApplied={selection.remove} onBusy={setApplying} />}
      </CrmBulkBar>}
      </div>
      </div>
    </div>} thread={conversationId ? <CrmInboxConversation key={conversationId} conversationId={conversationId} peerId={peerId} detailsOpen={detailsOpen}
      canSendManual={canSendManual} displayName={selectedItem ? crmConversationTitle(selectedItem) : undefined} photoUrl={selectedItem?.peer.photoUrl} onBack={back} onOpenDetails={openDetails} /> : <div className="m-auto p-6 text-center"><Inbox size={36} className="mx-auto mb-4 text-neutral-600" /><h2 className="text-lg font-medium text-neutral-200">{v2 ? t("crmInbox.empty.title") : tx("Your conversations, in one place")}</h2><p className="mt-2 text-sm text-neutral-500">{v2 ? t("crmInbox.empty.hint") : tx("Choose a conversation to read or reply.")}</p></div>}
      details={detailsOpen ? <ChatDetailsPanel hideTitle floatingClose={v2} closeLabel={v2 ? t("crmDetails.close") : undefined} title={selectedItem ? crmConversationTitle(selectedItem) : v2 ? t("crmDetails.title") : tx("Client details")} onClose={closeDetails}>
        {validDetail ? <Details key={detail.data!.id} conversation={detail.data!} item={selectedItem} canManage={canManage} canEditOwn={canEditOwn} currentMemberId={currentMemberId} canViewSales={canViewSales} /> : detail.error
          ? <ErrorState text={v2 ? t("crmDetails.loadFailed") : tx("Could not load the client details.")} onRetry={() => void detail.refetch()} />
          : <p className="text-sm text-neutral-400">{v2 ? t("crmDetails.loading") : tx("Loading client details…")}</p>}
        {preview}
      </ChatDetailsPanel> : undefined} />
    {menu && menuItem && <CrmConversationMenu key={menu.id} id={menu.id} contactId={menuItem.contact?.id} status={menuItem.manualSalesStatus ?? menuItem.contact?.manualSalesStatus} tags={menuItem.tags} archived={menuItem.state === "ARCHIVED"} effectiveStatus={menuItem.clientStatus} muteUntil={menuItem.telegramMuteUntil} canEdit={canEditMenu} initialSubmenu={menu.submenu}
      onDelete={canEditMenu && canSendManual ? () => setDeleteTarget({ id: menu.id, title: crmConversationTitle(menuItem) }) : undefined}
      onChannels={v2 && canEditMenu && menuItem.contact?.id ? () => setChannelTarget({ id: menuItem.contact!.id, name: crmConversationTitle(menuItem) }) : undefined}
      onPreview={v2 ? undefined : () => setPreviewId(menu.id)} point={menu} onDismiss={() => setMenu(null)} />}
    {channelTarget && <Modal open size="sm" title={`${t("crmDetails.channelsAndPrice")} · ${channelTarget.name}`} onClose={() => setChannelTarget(null)}>
      <div className="[&>section]:border-0 [&>section]:pt-0"><CrmClientLinks advertiserId={channelTarget.id} canEdit compact /></div>
    </Modal>}
    {bulkChats && <CrmBulkDeleteDialog chats={bulkChats}
      onClose={() => setBulkChats(null)} onFinished={(confirmed) => {
        if (conversationId && confirmed.includes(conversationId)) { navigated.current = false; detailNavigated.current = false; window.history.replaceState(null, "", keepDesign("/ad-sales/inbox")); }
        setPreviewId((current) => current && confirmed.includes(current) ? null : current);
        if (confirmed.length) selection.remove(confirmed);
      }} />}
    {deleteTarget && <CrmDeleteConversationDialog key={deleteTarget.id} {...deleteTarget}
      onClose={() => setDeleteTarget(null)} onConfirmed={(state) => {
        if (state === "IGNORED" && conversationId === deleteTarget.id) {
          navigated.current = false;
          detailNavigated.current = false;
          window.history.replaceState(null, "", keepDesign("/ad-sales/inbox"));
        }
        setPreviewId((current) => current === deleteTarget.id ? null : current);
        void reconcileDeletedConversation(client, deleteTarget.id, state);
        setDeletionNotice(Date.now());
        setDeleteTarget(null);
      }} />}
    {deletionNotice && (
      <div className={styles.successNotice}>
        <CrmSuccessNotice message={t("crmThread.conversationDeleted")} onDismiss={() => setDeletionNotice(null)} />
      </div>
    )}
    {!detailsOpen && preview}
  </div>;
}


function InboxStatusButton({ label, compactLabel, count, active, onClick, children }: {
  label: string;
  compactLabel?: string;
  count: number | string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return <Tooltip content={label} side="bottom" className={styles.statusItem}>
    <button type="button" aria-label={`${label} ${count}`} aria-pressed={active} onClick={onClick}
      className={`${styles.statusButton} ${active ? "border-blue-500 bg-blue-500/20 text-blue-100" : crmStatusTone}`}>
      {children}
      <span className={styles.statusLabel} aria-hidden>{compactLabel ?? label}</span>
      <span aria-hidden className="rounded-full bg-white/10 px-1 tabular-nums">{count}</span>
    </button>
  </Tooltip>;
}
