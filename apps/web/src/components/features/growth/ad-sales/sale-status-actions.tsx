"use client";

import type {
  TelegramAdSale,
  TelegramAdSalePlacement,
} from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import { pendingNativePublicationLineage } from "./ad-placement-lifecycle";

export type SaleActionKey =
  | "reserve"
  | "confirm"
  | "cancel"
  | "delete-publications"
  | "create-post"
  | "attach-post"
  | "schedule"
  | "publish"
  | "reconcile-published"
  | "complete-permanent"
  | "reschedule";

export function allowedSaleActions(
  sale: TelegramAdSale,
  placement?: TelegramAdSalePlacement | null,
): SaleActionKey[] {
  if (!placement) {
    const actions: SaleActionKey[] = [];
    if (sale.status === "DRAFT") actions.unshift("reserve");
    if (sale.status === "RESERVED") actions.unshift("confirm");
    if (
      sale.status === "DRAFT" ||
      sale.status === "RESERVED" ||
      sale.status === "CONFIRMED" ||
      sale.status === "IN_PROGRESS"
    ) {
      actions.push("cancel");
    }
    if (
      sale.placements.some((item) =>
        ["DRAFT", "RESERVED", "SCHEDULED"].includes(item.status) ||
        (item.status === "CANCELLED" && Boolean(item.managedPostId)),
      )
    ) {
      actions.push("delete-publications");
    }
    return actions;
  }

  const actions: SaleActionKey[] = [];
  if (!placement.managedPostId) {
    actions.push("create-post", "attach-post");
  }
  if (placement.status === "RESERVED" && placement.managedPostId) {
    actions.push("schedule");
  }
  if (placement.status === "SCHEDULED") {
    if (!pendingNativePublicationLineage(placement)) actions.push("publish");
    actions.push("reschedule");
  }
  if (placement.status === "PUBLISHED" && placement.isPermanentSnapshot) {
    actions.push("complete-permanent");
  }
  return actions;
}

export function SaleStatusActions({
  sale,
  placement,
  onAction,
  hideSchedule = false,
  excludeActions = [],
}: {
  sale: TelegramAdSale;
  placement?: TelegramAdSalePlacement | null;
  onAction: (action: SaleActionKey) => void;
  hideSchedule?: boolean;
  excludeActions?: SaleActionKey[];
}) {
  const actions = allowedSaleActions(sale, placement).filter(
    (action) =>
      (!hideSchedule || action !== "schedule") &&
      !excludeActions.includes(action),
  );

  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((action) => (
        <Button
          key={action}
          type="button"
          variant={
            action === "cancel" || action === "delete-publications"
              ? "danger"
              : "secondary"
          }
          onClick={() => onAction(action)}
          className="capitalize"
        >
          {action.replaceAll("-", " ")}
        </Button>
      ))}
    </div>
  );
}
