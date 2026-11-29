"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, Inbox, Mail, Search } from "lucide-react";
import type { CrmBoardStatus } from "@telegram-system/shared";
import { ChatShell } from "@/components/chat/chat-shell";
import { ChatDetailsPanel } from "@/components/chat/chat-details-panel";
import { ConversationList } from "@/components/chat/conversation-list";
import { CustomSelect, Input } from "@/components/ui/primitives";
import Link from "next/link";
import { CrmConversationMenu } from "./crm-conversation-menu";
import { CrmInboxPreview } from "./crm-inbox-preview";
import { crmStatusColumns, crmStatusTone } from "./crm-status-presentation";
import { crmMessagesOptions } from "@/lib/features/growth/crm-chat-cache";
import { getCrmInboxFacets, listCrmInboxConversations } from "@/lib/features/growth/crm-inbox-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { crmConversationTitle, toChatConversation } from "./crm-chat-adapter";
import { CrmInboxConversation } from "./crm-inbox-conversation";
import { CrmInboxDetails } from "./crm-inbox-details";
import { useCrmTagCreation } from "./crm-tag-creation";
import { CrmTagIcon, crmTagDisplayName, isCrmLocalTag } from "./crm-tag-presentation";
import { useInboxViewport } from "./use-inbox-viewport";
import styles from "./crm-inbox.module.css";

export function CrmInbox({ canManage, canSendManual, canViewSales = false, canEditOwn = false, currentMemberId, conversationId, peerId }: {
  canManage: boolean;
  canSendManual: boolean;
  canViewSales?: boolean;
  canEditOwn?: boolean;
  currentMemberId?: string;
  conversationId: string | null;
  peerId: string | null;
}) {
  const router = useRouter();
  const createTag = useCrmTagCreation();
  const client = useQueryClient();
  const searchParams = useSearchParams();
  const [unread, setUnread] = useState(false);
  const [status, setStatus] = useState<CrmBoardStatus | undefined>();
  const [tagId, setTagId] = useState("");
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const facets = useQuery({ queryKey: telegramCrmKeys.inboxFacets(), queryFn: ({ signal }) => getCrmInboxFacets(signal), staleTime: 60_000 });
  const fallbackTags = useQuery({
    queryKey: telegramCrmKeys.tags(),
    queryFn: ({ signal }) => telegramCrmApi.listTags(signal),
    enabled: facets.isError,
    staleTime: 60_000,
  });
  const tagOptions = facets.data?.tags ?? fallbackTags.data?.filter(isCrmLocalTag) ?? [];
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
  const detailsOpen = Boolean(conversationId && searchParams.get("details") === "1");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const params = useMemo(() => ({
    filter: unread ? "UNREAD" as const : "ALL" as const,
    search: debouncedSearch || undefined,
    clientStatus: status,
    tagId: tagId || undefined,
    limit: 100,
  }), [status, tagId, debouncedSearch, unread]);
  const list = useInfiniteQuery({
    queryKey: telegramCrmKeys.inboxConversationsList(params),
    queryFn: ({ pageParam, signal }) => listCrmInboxConversations(params, pageParam, signal),
    initialPageParam: null as string | null,
    placeholderData: undefined,
    getNextPageParam: (page) => page.hasMore ? page.nextCursor : undefined,
    // Keep the workspace-scoped inbox immediately available during CRM tab
    // navigation. The authenticated realtime stream reconciles active lists
    // on every connect/reconnect, and Inbox data stays memory-only.
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
  });
  const items = useMemo(() => {
    const unique = new Map((list.data?.pages.flatMap((page) => page.items) ?? []).map((item) => [item.id, item]));
    return [...unique.values()].sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "") || b.id.localeCompare(a.id));
  }, [list.data]);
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
    navigated.current = true;
    detailNavigated.current = false;
    // Replacing subsequent selections makes one browser Back return to the list.
    const href = `/ad-sales/inbox?conversationId=${encodeURIComponent(id)}`;
    if (conversationId) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  };
  const closeDetails = () => {
    if (detailNavigated.current) { detailNavigated.current = false; router.back(); }
    else router.replace(`/ad-sales/inbox?conversationId=${encodeURIComponent(conversationId!)}`, { scroll: false });
  };
  const openDetails = () => {
    if (!conversationId) return;
    if (detailsOpen) { closeDetails(); return; }
    detailNavigated.current = true;
    router.push(`/ad-sales/inbox?conversationId=${encodeURIComponent(conversationId)}&details=1`, { scroll: false });
  };
  const back = () => {
    if (navigated.current) { navigated.current = false; router.back(); }
    else router.replace("/ad-sales/inbox", { scroll: false });
  };
  const selectedItem = items.find((item) => item.id === conversationId);
  const previewItem = items.find(({ id }) => id === previewId);
  const previewPeer = previewItem?.peer ?? (previewId === conversationId ? detail.data?.peer : undefined);
  const previewTitle = previewItem ? crmConversationTitle(previewItem) : previewPeer
    ? [previewPeer.firstName, previewPeer.lastName].filter(Boolean).join(" ") || previewPeer.username || "Telegram"
    : undefined;
  const menuItem = items.find(({ id }) => id === menu?.id);
  const validDetail = detail.data && (!peerId || detail.data.telegramCrmPeerId === peerId);
  const preview = previewId && previewTitle ? <CrmInboxPreview conversationId={previewId} title={previewTitle}
    onClose={() => setPreviewId(null)} onOpen={() => { setPreviewId(null); if (previewId === conversationId) closeDetails(); else select(previewId); }} /> : null;
  return <div ref={viewport} className={styles.inbox} data-selected={Boolean(conversationId)}>
    <div className={styles.toolbar}>
      <div className={styles.statusBar} role="group" aria-label="Статусы клиентов">
        {[{ key: undefined, label: "Все", Icon: Inbox, iconClass: "" }, ...crmStatusColumns].map(({ key, label, Icon, iconClass }) => {
          const count = key ? facets.data?.statuses[key] : facets.data?.total;
          return <button key={key ?? "all"} type="button" aria-pressed={!unread && status === key} onClick={() => { setStatus(key); setUnread(false); }}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${!unread && status === key ? `border-blue-500 bg-blue-500/20 ${key === undefined ? "text-blue-200" : "text-white"}` : crmStatusTone}`}>
            <Icon size={16} aria-hidden="true" className={iconClass} />{label}
            <span className="rounded-full bg-white/10 px-1.5 tabular-nums">{count ?? (facets.isError ? "—" : "…")}</span>
          </button>;
        })}
        <button type="button" aria-pressed={unread} onClick={() => { setStatus(undefined); setUnread((active) => !active); }}
          className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${unread ? "border-blue-500 bg-blue-500/20 text-white" : crmStatusTone}`}>
          <Mail size={16} aria-hidden="true" className="text-blue-400" />Непрочитанные
          <span className="rounded-full bg-white/10 px-1.5 tabular-nums">{facets.data?.unread ?? (facets.isError ? "—" : "…")}</span>
        </button>
      </div>
    </div>
    <ChatShell selected={Boolean(conversationId)} list={<div className={styles.listLayout}>
      <div className={styles.listContent}>
      <div className="flex shrink-0 items-center gap-2 border-b border-neutral-800 p-3">
        <Link href="/ad-sales" aria-label="К клиентам" className="grid size-9 shrink-0 place-items-center rounded-lg border border-neutral-800 hover:bg-neutral-800"><ChevronLeft size={18} /></Link>
        <div className="relative min-w-0 flex-1"><Search size={16} className="pointer-events-none absolute left-3 top-3 text-neutral-500" /><Input className="pl-9" type="search" aria-label="Поиск по чатам" placeholder="Поиск по чатам" maxLength={100} value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        <div className="w-[clamp(5.5rem,32%,8.5rem)] shrink-0"><CustomSelect ariaLabel="Фильтр по тегам CRM" value={tagId} onChange={setTagId} searchable fitMenuContent
          allowEmptyCreate createOptionLabel={() => "Добавить тег"}
          onCreateOption={createTag && (canManage || canEditOwn) ? (name) => createTag({ name }) : undefined}
          onEditOption={createTag && canManage ? (id) => {
            const tag = tagOptions.find((option) => option.id === id);
            if (tag) createTag({ edit: tag });
          } : undefined}
          options={[{ value: "", label: "Теги", icon: <CrmTagIcon /> }, ...tagOptions.map((tag) => {
            const name = crmTagDisplayName(tag);
            return {
              value: tag.id,
              label: "count" in tag ? `${name} · ${tag.count}` : name,
              editLabel: `Редактировать тег ${name}`,
              icon: <CrmTagIcon tag={tag} />,
            };
          })]} /></div>
      </div>
      <ConversationList key={JSON.stringify(params)} items={items.map(toChatConversation)} selectedId={conversationId} onSelect={select}
        onContextMenu={(id, point) => setMenu({ id, ...point })} onPreview={setPreviewId} preloadPages compact
        loading={list.isLoading} error={Boolean(list.error)} onRetry={() => void list.refetch()}
        emptyText="Чатов с такими параметрами нет." errorText="Не удалось загрузить чаты."
        hasMore={list.hasNextPage} loadingMore={list.isFetchingNextPage} onLoadMore={() => void list.fetchNextPage()} />
      </div>
    </div>} thread={conversationId ? <CrmInboxConversation key={conversationId} conversationId={conversationId} peerId={peerId} detailsOpen={detailsOpen}
      canSendManual={canSendManual} displayName={selectedItem ? crmConversationTitle(selectedItem) : undefined} photoUrl={selectedItem?.peer.photoUrl} onBack={back} onOpenDetails={openDetails} /> : <div className="m-auto p-6 text-center"><Inbox size={36} className="mx-auto mb-4 text-neutral-600" /><h2 className="text-lg font-medium text-neutral-200">Your conversations, in one place</h2><p className="mt-2 text-sm text-neutral-500">Choose a conversation to read or reply.</p></div>}
      details={detailsOpen ? <ChatDetailsPanel hideTitle title={selectedItem ? crmConversationTitle(selectedItem) : "Client details"} onClose={closeDetails}>
        {validDetail ? <CrmInboxDetails key={detail.data!.id} conversation={detail.data!} canManage={canManage} canEditOwn={canEditOwn} currentMemberId={currentMemberId} canViewSales={canViewSales} /> : <p className="text-sm text-neutral-400">{detail.error ? "Не удалось загрузить данные клиента." : "Загружаем данные клиента…"}</p>}
        {preview}
      </ChatDetailsPanel> : undefined} />
    {menu && menuItem && <CrmConversationMenu key={menu.id} id={menu.id} contactId={menuItem.contact?.id} status={menuItem.contact?.manualSalesStatus} effectiveStatus={menuItem.clientStatus} muteUntil={menuItem.telegramMuteUntil} canEdit={canManage || Boolean(canEditOwn && currentMemberId && menuItem.contact?.ownerMemberId === currentMemberId)}
      onPreview={() => setPreviewId(menu.id)} point={menu} onDismiss={() => setMenu(null)} />}
    {!detailsOpen && preview}
  </div>;
}
