"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/ui/primitives";
import { authApi } from "@/lib/api";
import { authKeys } from "@/lib/query-keys";
import { useAiText } from "./ai-copy";
import { aiPermissions } from "./ai-format";

export type AiSectionTab = "usage" | "connections" | "limits" | "agents";

const TABS: readonly { id: AiSectionTab; href: string; label: string }[] = [
  { id: "usage", href: "/ai/usage", label: "Spending" },
  { id: "connections", href: "/ai/connections", label: "Connections" },
  { id: "limits", href: "/ai/limits", label: "Limits" },
  { id: "agents", href: "/ai/agents", label: "Agents" },
];

export type AiSectionContext = {
  workspaceId: string;
  permissions: ReturnType<typeof aiPermissions>;
};

/** Shared shell of the AI section: page header, sub-tab links and the access gate. */
export function AiSection({
  active,
  children,
}: {
  active: AiSectionTab;
  children: (context: AiSectionContext) => ReactNode;
}) {
  const t = useAiText();
  const me = useQuery({
    queryKey: authKeys.me(),
    queryFn: authApi.me,
    staleTime: 300_000,
  });
  const permissions = aiPermissions(me.data?.workspace.access);
  const subtitle =
    active === "agents" || active === "connections"
      ? undefined
      : t(
          "Workspace costs, token usage and execution limits. USD · UTC · 90-day history.",
        );
  return (
    <AppShell>
      <div className="min-w-0 space-y-5">
        <PageHeader title={t("AI")} subtitle={subtitle} />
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
            <nav
              aria-label={t("AI sections")}
              className="flex flex-wrap gap-2"
            >
              {TABS.map((tab) => (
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
            {children({
              workspaceId: me.data?.workspace.id ?? "",
              permissions,
            })}
          </>
        )}
      </div>
    </AppShell>
  );
}
