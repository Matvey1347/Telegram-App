import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Megaphone, FileText, Handshake, ListChecks, Network, Wallet, type LucideIcon } from "lucide-react";
import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";
import { CREATE_PARAM, createSlotParams, type CreateKind, type CreateSlot } from "@/hooks/use-create-request";
import type { TranslationKey } from "@/i18n/catalog";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

export type CreateAction = {
  kind: CreateKind;
  label: TranslationKey;
  Icon: LucideIcon;
  tone: "paid" | "waiting" | "vp" | "post" | "error" | "plain";
  href: string;
};

type CreateRule = Omit<CreateAction, "href"> & { page: string; permissionId: string };

/** Every action opens a window that already exists on `page` (see `useCreateRequest`). `permissionId` is the API's own create check. */
const RULES: readonly CreateRule[] = [
  { kind: "sale", label: "navigation.create.sale", Icon: Wallet, tone: "paid", page: "/ad-sales/sales", permissionId: "adSales.sales.create" },
  { kind: "pay-leads", label: "navigation.create.payLeads", Icon: ListChecks, tone: "paid", page: "/ad-sales/sales", permissionId: "adSales.sales.registerPayment" },
  { kind: "purchase", label: "navigation.create.purchase", Icon: Megaphone, tone: "waiting", page: "/ad-campaigns?section=campaigns", permissionId: "advertising.create" },
  { kind: "mutual-promotion", label: "navigation.create.mutual", Icon: Handshake, tone: "vp", page: "/ad-campaigns?section=mutual-promotion", permissionId: "advertising.create" },
  { kind: "own-channels", label: "navigation.create.ownChannels", Icon: Network, tone: "vp", page: "/ad-campaigns?section=mutual-promotion", permissionId: "advertising.create" },
  { kind: "post", label: "navigation.create.post", Icon: FileText, tone: "post", page: "/telegram-posts?postView=editor", permissionId: "posts.create" },
  { kind: "expense", label: "navigation.create.expense", Icon: ArrowUpRight, tone: "error", page: "/finance", permissionId: "finance.create" },
  { kind: "income", label: "navigation.create.income", Icon: ArrowDownLeft, tone: "paid", page: "/finance", permissionId: "finance.create" },
  { kind: "transfer", label: "navigation.create.transfer", Icon: ArrowLeftRight, tone: "plain", page: "/finance", permissionId: "finance.create" },
];

export function createActionsFor(access: Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined): CreateAction[] {
  return RULES.filter((rule) => workspaceCan(access, rule.permissionId)).map(({ kind, label, Icon, tone, page }) => ({
    kind, label, Icon, tone,
    href: `${page}${page.includes("?") ? "&" : "?"}${CREATE_PARAM}=${kind}`,
  }));
}

/** The same window, opened with this channel and time filled in. */
export function createHrefForSlot({ kind, href }: Pick<CreateAction, "kind" | "href">, slot: CreateSlot) {
  const params = createSlotParams(slot);
  if (kind !== "post") return `${href}&${params}`;
  // Posts live under their channel, and the bare address would open the last used one.
  params.set(CREATE_PARAM, kind);
  return buildTelegramPostsUrl({ channelId: slot.channelId, postView: "editor", extraParams: params });
}
