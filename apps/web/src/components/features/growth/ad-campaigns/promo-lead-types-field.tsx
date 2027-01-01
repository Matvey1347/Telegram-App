"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FormField } from "@/components/ui/primitives";
import { promosApi } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { CreateTypeDialog } from "./promo-lead-type-create";
import { CampaignMultiValueSelect } from "./campaign-multi-value-select";
import { useAuth } from "@/hooks/use-auth";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import type { PromoLeadType } from "@/lib/features/growth/marketing-api";
import { PromoTypeLabel } from "./promo-type-label";
import { PromoLeadTypeManager } from "./promo-lead-type-manager";

/** Choose types from the workspace catalog or create one. */
export function PromoLeadTypesField({
  value,
  onChange,
}: {
  value: string[];
  onChange: (types: string[]) => void;
}) {
  const i18n = useOptionalI18n();
  const { workspace } = useAuth();
  const [editing, setEditing] = useState<PromoLeadType | "new" | null>(null);
  const [managing, setManaging] = useState(false);
  const known = useQuery({
    queryKey: ["promos", "lead-types"],
    queryFn: promosApi.leadTypes,
  });
  const catalog = useQuery({
    queryKey: ["promos", "lead-type-catalog"],
    queryFn: promosApi.leadTypeCatalog,
  });
  const same = (a: string, b: string) =>
    a.toLocaleLowerCase("ru") === b.toLocaleLowerCase("ru");
  const types = [
    ...(catalog.data ?? []).map((item) => item.name),
    ...(known.data ?? []),
    ...value,
  ].filter((type, index, all) => all.findIndex((item) => same(item, type)) === index);
  const typesLabel = i18n?.t("ads.promo_types") ?? "Types";
  const hint = i18n?.t("ads.promo_types_hint") ?? "Pick a type. A creative pinned to a client needs none.";
  return (
    <FormField label={typesLabel}>
      <div className="space-y-2">
        <CampaignMultiValueSelect
          value={value.map((item) => types.find((type) => same(type, item)) ?? item)}
          onChange={onChange}
          placeholder={typesLabel}
          options={types.map((type) => {
            const item = catalog.data?.find((entry) => same(entry.name, type));
            return { value: type, label: type,
              labelContent: <PromoTypeLabel name={type} color={item?.color} />,
              icon: item?.iconPresentation ? <IconAvatar icon={item.iconPresentation} size="xs" decorative plain /> : undefined,
              edit: item && "color" in item && workspaceCan(workspace?.access, "advertising.editAny") ? {
                label: `${i18n?.t("ads.promo_edit_type") ?? "Edit type"}: ${type}`,
                onClick: () => setEditing(item),
              } : undefined,
            };
          })}
          action={workspaceCan(workspace?.access, "advertising.create") ? { label: i18n?.t("ads.promo_add_type") ?? "Add type", onClick: () => setEditing("new") } : undefined}
          secondaryAction={workspaceCan(workspace?.access, "advertising.create", "advertising.editAny") ? { label: i18n?.t("ads.promo_manage_types") ?? "Manage types", onClick: () => setManaging(true) } : undefined}
        />
        <p className="text-xs text-neutral-400">{hint}</p>
        {editing && <CreateTypeDialog existing={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} onCreated={(name) => {
          if (editing === "new" && !value.some((item) => same(item, name))) onChange([...value, name]);
          else if (editing !== "new" && editing.name !== name) onChange(value.map((item) => same(item, editing.name) ? name : item));
        }} />}
        {managing && <PromoLeadTypeManager onClose={() => setManaging(false)} onCreated={(name) => {
          if (!value.some((item) => same(item, name))) onChange([...value, name]);
        }} onRenamed={(oldName, newName) => {
          if (oldName !== newName) onChange(value.map((item) => same(item, oldName) ? newName : item));
        }} />}
      </div>
    </FormField>
  );
}
