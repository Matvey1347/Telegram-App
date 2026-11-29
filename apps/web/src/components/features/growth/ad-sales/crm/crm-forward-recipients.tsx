"use client";

import { useEffect, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type { CrmBoardStatus, CrmInboxConversationItem } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button, CustomSelect, Input } from "@/components/ui/primitives";
import { inboxItemMatches, type CrmInboxData } from "@/lib/features/growth/crm-inbox-cache";
import { listCrmInboxConversations, type CrmInboxConversationParams } from "@/lib/features/growth/crm-inbox-api";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { crmConversationTitle } from "./crm-chat-adapter";
import { crmStatusColumns } from "./crm-status-presentation";

type RecipientProps = {
  workspaceId: string;
  accountId: string;
  sourceId: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
};

const baseParams = { filter: "ALL", limit: 100 } as const;

function available(rows: CrmInboxConversationItem[], { workspaceId, accountId, sourceId }: RecipientProps) {
  const unique = new Map(rows.map((item) => [item.id, item]));
  return [...unique.values()].filter((item) =>
    item.workspaceId === workspaceId && item.account.id === accountId && item.id !== sourceId &&
    item.state === "ACTIVE" && item.contact?.manualSalesStatus !== "DO_NOT_CONTACT",
  ).sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
}

function Recipient({ item, disabled, onSelect, menu }: {
  item: CrmInboxConversationItem;
  disabled?: boolean;
  onSelect: RecipientProps["onSelect"];
  menu?: boolean;
}) {
  const title = crmConversationTitle(item);
  const status = crmStatusColumns.find(({ key }) => key === item.clientStatus)?.label;
  return <button type="button" role={menu ? "menuitem" : undefined} disabled={disabled}
    onClick={() => onSelect(item.id)}
    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-neutral-200 hover:bg-neutral-800 disabled:opacity-50">
    <IconAvatar label={title} size="sm" decorative className="!rounded-full" icon={item.peer.photoUrl
      ? { type: "image", id: item.peer.id, name: title, url: item.peer.photoUrl } : null} />
    <span className="min-w-0">
      <span className="block truncate">{title}</span>
      <span className="block truncate text-xs text-neutral-400">
        {[item.peer.username && `@${item.peer.username}`, status].filter(Boolean).join(" · ")}
      </span>
    </span>
  </button>;
}

export function CrmQuickForwardRecipients(props: RecipientProps) {
  const client = useQueryClient();
  const rows = client.getQueriesData<CrmInboxData>({ queryKey: telegramCrmKeys.inboxConversations() })
    .flatMap(([, data]) => data?.pages.flatMap(({ items }) => items) ?? []);
  const recipients = available(rows, props);
  return recipients.length ? recipients.slice(0, 12).map((item) =>
    <Recipient key={item.id} item={item} menu disabled={props.disabled} onSelect={props.onSelect} />,
  ) : <p className="px-2 py-1 text-xs text-neutral-400">Click Forward to find a conversation.</p>;
}

export function CrmForwardRecipients(props: RecipientProps) {
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState<CrmBoardStatus>();
  const base = client.getQueryData<CrmInboxData>(telegramCrmKeys.inboxConversationsList(baseParams));
  const hasAll = base?.pages.at(-1)?.hasMore === false;
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const params: CrmInboxConversationParams = {
    ...baseParams,
    clientStatus: status,
    search: debouncedSearch || undefined,
  };
  const query = useInfiniteQuery({
    queryKey: telegramCrmKeys.inboxConversationsList(params),
    queryFn: ({ pageParam, signal }) => listCrmInboxConversations(params, pageParam, signal),
    enabled: !hasAll,
    staleTime: 5 * 60_000,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.hasMore ? page.nextCursor : undefined,
  });
  const localFilter = { ...params, search: search.trim() || undefined };
  const rows = client.getQueriesData<CrmInboxData>({ queryKey: telegramCrmKeys.inboxConversations() })
    .flatMap(([, data]) => data?.pages.flatMap(({ items }) => items) ?? []);
  const recipients = available(rows, props).filter((item) => inboxItemMatches(item, localFilter));
  return <div className="space-y-3">
    <label className="block text-sm">Search clients and chats<Input value={search} maxLength={100} onChange={(event) => setSearch(event.target.value)} /></label>
    <CustomSelect value={status ?? ""} onChange={(value) => setStatus((value || undefined) as CrmBoardStatus | undefined)}
      ariaLabel="Filter by status" searchable={false}
      options={[{ value: "", label: "All statuses" }, ...crmStatusColumns.map(({ key, label }) => ({ value: key, label }))]} />
    <div className="max-h-72 overflow-y-auto">
      {recipients.map((item) => <Recipient key={item.id} item={item} disabled={props.disabled} onSelect={props.onSelect} />)}
      {!recipients.length && !query.isFetching && !query.isError && <p className="py-2 text-sm text-neutral-400">No matching conversations.</p>}
    </div>
    {query.isFetching && <p role="status" className="text-xs text-neutral-400">Loading conversations…</p>}
    {query.isError && <Button variant="secondary" onClick={() => void query.refetch()}>Retry loading conversations</Button>}
    {!hasAll && query.hasNextPage && <Button variant="secondary" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>Load more conversations</Button>}
  </div>;
}
