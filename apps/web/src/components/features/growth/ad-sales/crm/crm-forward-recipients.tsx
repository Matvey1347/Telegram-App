"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CrmBoardStatus, CrmInboxConversationItem } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button, CustomSelect, Input } from "@/components/ui/primitives";
import { inboxItemMatches, type CrmInboxData } from "@/lib/features/growth/crm-inbox-cache";
import { crmAllInboxParams, useCrmInboxConversations } from "@/lib/features/growth/use-crm-inbox-conversations";
import { ActionMenuItem } from "@/components/ui/action-menu";
import { ConversationList } from "@/components/chat/conversation-list";
import { Forward, Inbox, Search } from "lucide-react";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { crmConversationTitle, toChatConversation } from "./crm-chat-adapter";
import { statusColumn, useCrmStatusColumns } from "./use-crm-status-columns";
import { useUiText } from "@/i18n/ui-text";

type RecipientProps = {
  workspaceId: string;
  accountId: string;
  sourceId: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
};

function available(rows: CrmInboxConversationItem[], { workspaceId, accountId, sourceId }: Pick<RecipientProps, "workspaceId" | "accountId" | "sourceId">) {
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
  const tx = useUiText();
  const title = crmConversationTitle(item);
  const columns = useCrmStatusColumns();
  const statusLabel = item.clientStatus ? statusColumn(columns, item.clientStatus)?.label : undefined;
  const status = statusLabel && tx(statusLabel);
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

export function CrmQuickForwardRecipients({ onBrowse, ...props }: RecipientProps & { onBrowse?: () => void }) {
  const tx = useUiText();
  const client = useQueryClient();
  const rows = client.getQueriesData<CrmInboxData>({ queryKey: telegramCrmKeys.inboxConversations() })
    .flatMap(([, data]) => data?.pages.flatMap(({ items }) => items) ?? []);
  const recipients = available(rows, props);
  return <>
    {recipients.slice(0, 12).map((item) =>
      <Recipient key={item.id} item={item} menu disabled={props.disabled} onSelect={props.onSelect} />,
    )}
    {onBrowse && <div className={recipients.length ? "mt-1 border-t border-neutral-700 pt-1" : undefined}>
      <ActionMenuItem disabled={props.disabled} icon={<Forward size={16} aria-hidden />} onClick={onBrowse}>
        {tx("Search all chats")}
      </ActionMenuItem>
    </div>}
  </>;
}

export function CrmForwardRecipients(props: RecipientProps) {
  const tx = useUiText();
  const columns = useCrmStatusColumns();
  const { accountId, sourceId, workspaceId, disabled, onSelect } = props;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<CrmBoardStatus>();
  const [selected, setSelected] = useState<string>();
  const query = useCrmInboxConversations(crmAllInboxParams, true);
  const eligible = useMemo(() => available(
    query.data?.pages.flatMap((page) => page.items) ?? [],
    { workspaceId, accountId, sourceId },
  ), [accountId, query.data, sourceId, workspaceId]);
  const items = useMemo(() => eligible
    .filter((item) => inboxItemMatches(item, { ...crmAllInboxParams, clientStatus: status, search: search.trim() || undefined }))
    .map((item) => ({ ...toChatConversation(item, columns, tx), tags: undefined, unreadCount: 0 })),
  [columns, eligible, search, status, tx]);
  const selection = items.find((item) => item.id === selected);
  const retry = () => query.isFetchNextPageError
    ? void query.fetchNextPage({ cancelRefetch: false })
    : void query.refetch();

  return <div className="space-y-3">
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,40%)] items-center gap-2">
      <label className="relative min-w-0">
        <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
        <Input aria-label={tx("Search clients and chats")} placeholder={tx("Search chats")} maxLength={100}
          className="w-full !pl-9" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <CustomSelect value={status ?? ""} onChange={(value) => setStatus((value || undefined) as CrmBoardStatus | undefined)}
        ariaLabel={tx("Filter by status")} searchable={false} fitMenuContent options={[
          { value: "", label: tx("All statuses"), icon: <Inbox size={15} className="text-blue-300" aria-hidden /> },
          ...columns.map(({ key, label, Icon, iconClass }) => ({ value: key, label: tx(label), icon: <Icon size={15} className={iconClass} aria-hidden /> })),
        ]} />
    </div>
    <div className="flex h-[min(20rem,50dvh)] flex-col overflow-hidden rounded-lg border border-neutral-800">
      <ConversationList compact items={items} selectedId={selection?.id} loading={query.isPending || query.isFetchingNextPage} error={query.isError}
        emptyText={tx("No matching conversations.")} onRetry={retry} onSelect={(id) => { if (!disabled) setSelected(id); }} />
    </div>
    <div className="flex min-h-9 items-center justify-between gap-2">
      <span className="text-xs text-neutral-400" role="status">
        {(query.isPending || query.isFetchingNextPage) && tx("Loading conversations…")}
      </span>
      <Button disabled={disabled || !selection} onClick={() => { if (selection) onSelect(selection.id); }}>
        <Forward size={15} aria-hidden />{" "}{tx("Forward")}
      </Button>
    </div>
  </div>;
}
