import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CircleDollarSign, FileText, Handshake, TrendingUp, type LucideIcon } from "lucide-react";
import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";
import { CREATE_PARAM, type CreateKind } from "@/hooks/use-create-request";
import type { TranslationKey } from "@/i18n/catalog";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

export type CreateAction = {
  kind: CreateKind;
  label: TranslationKey;
  Icon: LucideIcon;
  tone: "paid" | "waiting" | "vp" | "post" | "error" | "plain";
  href: string;
};

type CreateRule = Omit<CreateAction, "href"> & { page: string; permissionIds: readonly string[] };

/** Every action opens a window that already exists on `page` (see `useCreateRequest`). */
const RULES: readonly CreateRule[] = [
  { kind: "sale", label: "navigation.create.sale", Icon: CircleDollarSign, tone: "paid", page: "/ad-sales/sales", permissionIds: ["adSales.sales.create", "adSales.sales.manage"] },
  { kind: "purchase", label: "navigation.create.purchase", Icon: TrendingUp, tone: "waiting", page: "/ad-campaigns?section=campaigns", permissionIds: ["advertising.create"] },
  { kind: "mutual-promotion", label: "navigation.create.mutual", Icon: Handshake, tone: "vp", page: "/ad-campaigns?section=mutual-promotion", permissionIds: ["advertising.create"] },
  { kind: "post", label: "navigation.create.post", Icon: FileText, tone: "post", page: "/telegram-posts?postView=editor", permissionIds: ["posts.create"] },
  { kind: "expense", label: "navigation.create.expense", Icon: ArrowUpRight, tone: "error", page: "/finance", permissionIds: ["finance.create"] },
  { kind: "income", label: "navigation.create.income", Icon: ArrowDownLeft, tone: "paid", page: "/finance", permissionIds: ["finance.create"] },
  { kind: "transfer", label: "navigation.create.transfer", Icon: ArrowLeftRight, tone: "plain", page: "/finance", permissionIds: ["finance.create"] },
];

export function createActionsFor(access: Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined): CreateAction[] {
  return RULES.filter((rule) => workspaceCan(access, ...rule.permissionIds)).map(({ kind, label, Icon, tone, page }) => ({
    kind, label, Icon, tone,
    href: `${page}${page.includes("?") ? "&" : "?"}${CREATE_PARAM}=${kind}`,
  }));
}
