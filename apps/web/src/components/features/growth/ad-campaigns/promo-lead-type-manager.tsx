"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { Button, Modal } from "@/components/ui/primitives";
import { useAuth } from "@/hooks/use-auth";
import { promosApi } from "@/lib/api";
import type { PromoLeadType } from "@/lib/features/growth/marketing-api";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { CreateTypeDialog } from "./promo-lead-type-create";
import { PromoTypeLabel } from "./promo-type-label";

export function PromoLeadTypeManager({ onClose, onCreated, onRenamed }: {
  onClose: () => void;
  onCreated?: (name: string) => void;
  onRenamed?: (oldName: string, newName: string) => void;
}) {
  const i18n = useOptionalI18n();
  const { workspace } = useAuth();
  const [dialog, setDialog] = useState<PromoLeadType | "new" | null>(null);
  const catalog = useQuery({ queryKey: ["promos", "lead-type-catalog"], queryFn: promosApi.leadTypeCatalog });
  const canCreate = workspaceCan(workspace?.access, "advertising.create");
  const canEdit = workspaceCan(workspace?.access, "advertising.editAny");
  const title = i18n?.t("ads.promo_types") ?? "Types";
  const add = i18n?.t("ads.promo_add_type") ?? "Add type";
  const edit = i18n?.t("ads.promo_edit_type") ?? "Edit type";
  const loading = i18n?.t("common.loading") ?? "Loading…";
  const error = i18n?.t("common.error.short") ?? "Error";
  const empty = i18n?.t("ads.promo_types_empty") ?? "No types yet.";
  return <Modal open onClose={onClose} title={title} size="sm">
    <div className="space-y-2">
      {catalog.isLoading && <p role="status">{loading}</p>}
      {catalog.isError && <p role="alert">{error}</p>}
      {!catalog.isLoading && !catalog.isError && !catalog.data?.length && <p>{empty}</p>}
      {(catalog.data ?? []).map(item => <div key={item.name} className="flex min-w-0 items-center gap-2 rounded-lg border border-neutral-700 px-3 py-1">
        {item.iconPresentation && <IconAvatar icon={item.iconPresentation} size="xs" decorative plain />}
        <span className="min-w-0 flex-1"><PromoTypeLabel name={item.name} color={item.color} /></span>
        {canEdit && "color" in item && <button type="button" className="flex size-11 shrink-0 items-center justify-center rounded-lg" aria-label={`${edit}: ${item.name}`} onClick={() => setDialog(item)}><Pencil size={16} aria-hidden /></button>}
      </div>)}
      {canCreate && <Button type="button" variant="secondary" onClick={() => setDialog("new")}>{add}</Button>}
    </div>
    {dialog && <CreateTypeDialog existing={dialog === "new" ? undefined : dialog} onClose={() => setDialog(null)} onCreated={name => {
      if (dialog === "new") onCreated?.(name); else onRenamed?.(dialog.name, name);
    }} />}
  </Modal>;
}
