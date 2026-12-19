"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/layout/app-shell";
import { PageTabHead } from "@/components/layout/page-tab-head";
import { Button, LoadingState, PageHeader } from "@/components/ui/primitives";
import { telegramCrmKeys } from "@/lib/features/growth/telegram-crm-query";
import { CrmClientViews } from "./crm-client-views";
import { leadAccess } from "@/lib/features/growth/lead-discovery-query";
import { CrmAccountSyncPanel } from "./crm-account-sync-panel";
import { CrmTagCreationProvider } from "./crm-tag-creation";
import { CrmInbox } from "./crm-inbox";
import { CrmNavigation } from "./crm-navigation";
import type { AdSalesSurface } from "./crm-routes";
import { accountApi, authApi } from "@/lib/api";
import { accountKeys, authKeys } from "@/lib/query-keys";
import { crmPermissions } from "./crm-permissions";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { CrmCreateClientDialog } from "./crm-create-client-dialog";
import { CrmAnalytics } from "./crm-analytics";
import { CrmAdSaleLauncher } from "./crm-ad-sale-launcher";
import { useCrmInboxRealtime } from "@/lib/features/growth/use-crm-inbox-realtime";
import { useOptionalI18n } from "@/providers/i18n-provider";

export function CrmWorkspace({
  surface,
}: {
  surface: Exclude<AdSalesSurface, { kind: "legacy" }>;
}) {
  const router = useRouter();
  const i18n = useOptionalI18n();
  const [addingClient, setAddingClient] = useState(false);
  const [addingSale, setAddingSale] = useState(false);
  const me = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    staleTime: 5 * 60_000,
  });
  const permissions = crmPermissions(me.data?.workspace.access);
  const hasCrmView = permissions.canViewOwn || permissions.canViewAll;
  const hasLeadView = leadAccess(me.data?.workspace.access).view;
  const canViewSales = permissions.canViewSales;
  const account = useQuery({
    queryKey: accountKeys.shell(),
    queryFn: accountApi.shell,
    enabled: hasCrmView && permissions.canEditOwn,
    staleTime: 5 * 60_000,
  });
  useCrmInboxRealtime(me.data?.workspace.id, hasCrmView);
  const unread = useQuery({
    queryKey: telegramCrmKeys.unread(),
    queryFn: ({ signal }) => telegramCrmApi.getUnread(signal),
    enabled: hasCrmView,
  });
  useEffect(() => {
    if (me.isSuccess && !hasCrmView && !hasLeadView && canViewSales)
      router.replace("/ad-sales/sales");
  }, [canViewSales, hasCrmView, hasLeadView, me.isSuccess, router]);
  const title =
    surface.kind === "inbox"
      ? "CRM inbox"
      : surface.kind === "analytics"
        ? "CRM analytics"
        : surface.kind === "settings"
          ? (i18n?.t("crm.settings.nav") ?? "Settings")
          : "CRM contacts";
  const subtitle =
    surface.kind === "inbox"
      ? "Telegram conversations, clients and follow-up."
      : surface.kind === "analytics"
        ? "Client growth, buyers, conversion, and average order value."
        : surface.kind === "settings"
          ? (i18n?.t("crm.settings.description") ??
            "Manage Telegram accounts and CRM import settings.")
          : "Customer relationships and account-specific Telegram conversations.";
  if (!me.data)
    return (
      <AppShell>
        <LoadingState text="Loading CRM access…" />
      </AppShell>
    );
  if (!hasCrmView && !(hasLeadView && surface.kind === "contacts"))
    return (
      <AppShell>
        <p className="rounded-xl border border-amber-800 bg-amber-950/25 p-4 text-sm text-amber-200">
          CRM access is not enabled for this workspace role.
        </p>
      </AppShell>
    );
  const content = (regionalControls?: React.ReactNode) => (
      <CrmTagCreationProvider>
        <PageTabHead title="CRM" emoji="💬" color="#0f766e" />
        {surface.kind !== "inbox" && <div>
          <PageHeader
            title={title}
            subtitle={`${subtitle}${unread.data?.total ? ` ${unread.data.total} unread.` : ""}`}
            action={
              <div className="flex flex-wrap gap-2">
                {surface.kind === "contacts" &&
                (permissions.canEditOwn || permissions.canEditAll) ? (
                  <Button className="h-11" onClick={() => setAddingClient(true)}>
                    <Plus size={18} /> Add client
                  </Button>
                ) : null}
                <Button className="h-11" onClick={() => setAddingSale(true)}>
                  <Plus size={18} /> Sell ad
                </Button>
              </div>
            }
          />
          <CrmNavigation
            canViewInbox={hasCrmView}
            canViewSales={canViewSales}
            canViewSettings={hasCrmView}
            inboxUnread={unread.data?.inbox}
          />
        </div>}
        {surface.kind === "settings" ? (
          <CrmAccountSyncPanel canEdit={permissions.canEditAll} />
        ) : null}
        {surface.kind === "contacts" ? (
          <CrmClientViews
            canViewContacts={hasCrmView}
            canViewLeads={hasLeadView}
            initialContactId={surface.contactId}
            initialConversationId={surface.conversationId}
          />
        ) : null}
        {surface.kind === "inbox" ? (
          hasCrmView ? (
            <div className="min-w-0">
              <CrmNavigation
                canViewInbox={hasCrmView}
                canViewSales={canViewSales}
                canViewSettings={hasCrmView}
                inboxUnread={unread.data?.inbox}
                inboxLayout
                threadOpen={Boolean(surface.conversationId)}
              />
              <CrmInbox
                key={me.data.workspace.id}
                canManage={permissions.canEditAll}
                canSendManual={permissions.canSendManual}
                canViewSales={canViewSales}
                canEditOwn={permissions.canEditOwn}
                currentMemberId={account.data?.workspaceMemberId}
                conversationId={surface.conversationId}
                peerId={surface.peerId}
                regionalControls={regionalControls}
              />
            </div>
          ) : (
            <p className="rounded-xl border border-amber-800 bg-amber-950/25 p-4 text-sm text-amber-200">
              Inbox requires permission to view all CRM contacts.
            </p>
          )
        ) : null}
        {surface.kind === "analytics" ? <CrmAnalytics /> : null}
        <CrmAdSaleLauncher
          open={addingSale}
          onClose={() => setAddingSale(false)}
        />
        <CrmCreateClientDialog
          open={addingClient}
          onClose={() => setAddingClient(false)}
          canEditAll={permissions.canEditAll}
        />
      </CrmTagCreationProvider>
  );
  return <AppShell>{surface.kind === "inbox" && hasCrmView ? content : content()}</AppShell>;
}
