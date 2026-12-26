"use client";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import Link from "@/components/navigation/link";
import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/layout/app-shell";
import { SectionTabs, useIsV2 } from "@/components/layout/v2/section-tabs";
import { PageHeader } from "@/components/ui/primitives";
import { authApi } from "@/lib/api";
import { authKeys } from "@/lib/query-keys";
import { useAiText } from "./ai-copy";
import { aiPermissions } from "./ai-format";

export type AiSectionTab = "usage" | "limits" | "agents" | "settings";

const TABS: readonly { id: AiSectionTab; href: string; label: string; v2Only?: boolean }[] = [
  { id: "usage", href: "/ai/usage", label: "Spending" },
  { id: "limits", href: "/ai/limits", label: "Limits", v2Only: true },
  { id: "agents", href: "/ai/agents", label: "Agents" },
  { id: "settings", href: "/ai/settings", label: "Settings" },
];

export type AiSectionContext = {
  workspaceId: string;
  permissions: ReturnType<typeof aiPermissions>;
};

/** Shared shell of the AI section: page header, sub-tab links and the access gate. */
export function AiSection({
  active,
  trailing,
  children,
}: {
  active: AiSectionTab;
  /** Page action shown to the right of the tabs. */
  trailing?: (context: AiSectionContext) => ReactNode;
  children: (context: AiSectionContext) => ReactNode;
}) {
  const t = useAiText();
  const v2 = useIsV2();
  const search = useSearchParams();
  const tabHref = (tab: AiSectionTab) => {
    const params = new URLSearchParams(search.toString());
    params.set("tab", tab);
    return `/ai?${params}`;
  };
  const me = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    staleTime: 300_000,
  });
  const permissions = aiPermissions(me.data?.workspace.access);
  const context = { workspaceId: me.data?.workspace.id ?? "", permissions };
  return (
    <AppShell>
      <div className="min-w-0 space-y-5">
        <PageHeader title={t("AI")} />
        {me.isLoading ? (
          <p role="status">{t("Loading access…")}</p>
        ) : me.isError ? (
          <p role="alert">{t("Workspace access could not be loaded.")}</p>
        ) : !permissions.view && !permissions.manage ? (
          <p role="alert">
            {t("AI usage permission is required for this workspace.")}
          </p>
        ) : (
          <>
            {v2 ? (
              <SectionTabs
                label={t("AI sections")}
                tabs={TABS.filter((tab) => tab.id !== "limits").map((tab) => ({ id: tab.id, label: t(tab.label), href: tabHref(tab.id), active: tab.id === active }))}
                trailing={trailing?.(context)}
              />
            ) : <div className="flex flex-wrap items-center justify-between gap-2">
              <nav
                aria-label={t("AI sections")}
                className="flex flex-wrap gap-2"
              >
                {TABS.filter((tab) => !tab.v2Only).map((tab) => (
                  <Link
                    key={tab.id}
                    href={tab.href}
                    aria-current={tab.id === active ? "page" : undefined}
                    className={`inline-flex min-h-9 items-center rounded-lg px-3 text-sm font-medium transition ${
                      tab.id === active
                        ? "bg-blue-600 text-white"
                        : "border border-neutral-700 text-neutral-300 hover:bg-neutral-900 hover:text-white"
                    }`}
                  >
                    {t(tab.label)}
                  </Link>
                ))}
              </nav>
              {trailing?.(context)}
            </div>}
            {children(context)}
          </>
        )}
      </div>
    </AppShell>
  );
}
