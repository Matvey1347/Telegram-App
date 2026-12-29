import { FileText, Handshake, Landmark, ListChecks, Network, Wallet, type LucideIcon } from "lucide-react";
import type { EffectiveWorkspaceAccess } from "@telegram-system/shared";
import { CREATE_PARAM, createSlotParams, type CreateKind, type CreateSlot } from "@/hooks/use-create-request";
import type { TranslationKey } from "@/i18n/catalog";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

export type CreateAction = {
  kind: CreateKind;
  label: TranslationKey;
  Icon: LucideIcon;
  tone: "paid" | "vp" | "post" | "plain";
  href: string;
};

type CreateRule = Omit<CreateAction, "href"> & { page: string; permissionId: string; alsoAny?: readonly string[] };

/** Every action opens a window that already exists on `page` (see `useCreateRequest`). `permissionId` is the API's own create check, `alsoAny` a second one. */
const RULES: readonly CreateRule[] = [
  { kind: "sale", label: "navigation.create.sale", Icon: Wallet, tone: "paid", page: "/ad-sales/sales", permissionId: "adSales.sales.create" },
  { kind: "pay-leads", label: "navigation.create.payLeads", Icon: ListChecks, tone: "paid", page: "/ad-sales/sales", permissionId: "adSales.sales.registerPayment", alsoAny: ["adSales.sales.editOwn", "adSales.sales.editAny"] },
  { kind: "mutual-promotion", label: "navigation.create.mutual", Icon: Handshake, tone: "vp", page: "/ad-campaigns?section=mutual-promotion", permissionId: "advertising.create" },
  { kind: "own-channels", label: "navigation.create.ownChannels", Icon: Network, tone: "vp", page: "/ad-campaigns?section=mutual-promotion", permissionId: "advertising.create" },
  { kind: "post", label: "navigation.create.post", Icon: FileText, tone: "post", page: "/telegram-posts?postView=editor", permissionId: "posts.create" },
  { kind: "finance", label: "navigation.create.finance", Icon: Landmark, tone: "plain", page: "/finance", permissionId: "finance.create" },
];

/** The owner's four rows of the "＋" menu (24.12.2026), in this order. A free slot has its own rows. */
const MENU: readonly CreateKind[] = ["sale", "pay-leads", "mutual-promotion", "finance"];

export function createActionsFor(access: Pick<EffectiveWorkspaceAccess, "isOwner" | "permissionKeys"> | null | undefined): CreateAction[] {
  return RULES.filter((rule) => workspaceCan(access, rule.permissionId) && (!rule.alsoAny || workspaceCan(access, ...rule.alsoAny))).map(({ kind, label, Icon, tone, page }) => ({
    kind, label, Icon, tone,
    href: `${page}${page.includes("?") ? "&" : "?"}${CREATE_PARAM}=${kind}`,
  }));
}

/** Rows of the "＋" menu. Promotion opens on "Mutual promotion"; own channels and folders are its other tabs. */
export function createMenuFor(access: Parameters<typeof createActionsFor>[0]): CreateAction[] {
  const actions = createActionsFor(access);
  return MENU.flatMap((kind) => actions.filter((action) => action.kind === kind))
    .map((action) => action.kind === "mutual-promotion" ? { ...action, label: "navigation.create.promotion" } : action);
}

/** The same window, opened with this channel and time, or only this day, filled in. */
export function createHrefForSlot({ kind, href }: Pick<CreateAction, "kind" | "href">, slot: CreateSlot) {
  const params = createSlotParams(slot);
  // The post editor has no day without a time, so there the plain window opens.
  if (kind === "post" && slot.channelId === null) return href;
  if (kind !== "post") return `${href}&${params}`;
  // Posts live under their channel, and the bare address would open the last used one.
  params.set(CREATE_PARAM, kind);
  return buildTelegramPostsUrl({ channelId: slot.channelId, postView: "editor", extraParams: params });
}
