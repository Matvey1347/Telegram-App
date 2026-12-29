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
import { CrmBlockedChatsPanel } from "./crm-blocked-chats-panel";
import { CrmTagCreationProvider } from "./crm-tag-creation";
import { CrmInbox } from "./crm-inbox";
import { CrmNavigation } from "./crm-navigation";
import type { AdSalesSurface } from "./crm-routes";
import { accountApi, authApi } from "@/lib/api";
import { accountKeys, authKeys } from "@/lib/query-keys";
import { crmPermissions } from "./crm-permissions";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { CrmAnalytics } from "./crm-analytics";
import { CrmAdSaleLauncher } from "./crm-ad-sale-launcher";
import { useCrmInboxRealtime } from "@/lib/features/growth/use-crm-inbox-realtime";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useCrmSalesCopy } from "./crm-sales-copy";
import { useUiText } from "@/i18n/ui-text";

export function CrmWorkspace({
  surface,
}: {
  surface: Exclude<AdSalesSurface, { kind: "legacy" }>;
}) {
  const tx = useUiText();
  const router = useRouter();
  const i18n = useOptionalI18n();
  const t = useCrmSalesCopy();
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
      ? t("crmClients.title.inbox")
      : surface.kind === "analytics"
        ? t("crmClients.title.analytics")
        : surface.kind === "settings"
          ? (i18n?.t("crm.settings.nav") ?? "Settings")
          : t("crmClients.title.clients");
  const subtitle =
    surface.kind === "inbox"
      ? t("crmClients.subtitle.inbox")
      : surface.kind === "analytics"
        ? t("crmClients.subtitle.analytics")
        : surface.kind === "settings"
          ? (i18n?.t("crm.settings.description") ??
            tx("Manage Telegram accounts and CRM import settings."))
          : undefined;
  if (!me.data)
    return (
      <AppShell>
        <LoadingState text={t("crmClients.access.loading")} />
      </AppShell>
    );
  if (!hasCrmView && !(hasLeadView && surface.kind === "contacts"))
    return (
      <AppShell>
        <p className="rounded-xl border border-amber-800 bg-amber-950/25 p-4 text-sm text-amber-200">
          {t("crmClients.access.role")}
        </p>
      </AppShell>
    );
  const content = (regionalControls?: React.ReactNode) => (
      <CrmTagCreationProvider>
        <PageTabHead title={tx("CRM")} emoji="💬" color="#0f766e" />
        {surface.kind !== "inbox" && <div>
          <PageHeader
            title={title}
            subtitle={subtitle}
            action={
              <div className="flex flex-wrap gap-2">
                <Button className="h-11" onClick={() => setAddingSale(true)}>
                  <Plus size={18} /> {t("crmClients.sellAd")}
                </Button>
              </div>
            }
          />
          <CrmNavigation
            canViewInbox={hasCrmView}
            canViewSales={canViewSales}
            canViewSettings={hasCrmView}
          />
        </div>}
        {surface.kind === "settings" ? (
          <>
            <CrmAccountSyncPanel canEdit={permissions.canEditAll} />
            {permissions.canSendManual && <CrmBlockedChatsPanel />}
          </>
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
              {t("crmClients.access.inbox")}
            </p>
          )
        ) : null}
        {surface.kind === "analytics" ? <CrmAnalytics /> : null}
        <CrmAdSaleLauncher
          open={addingSale}
          onClose={() => setAddingSale(false)}
        />
      </CrmTagCreationProvider>
  );
  return <AppShell>{surface.kind === "inbox" && hasCrmView ? content : content()}</AppShell>;
}
