"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FormField, Input } from "@/components/ui/primitives";
import { promosApi } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { StepField } from "@/components/ui/v2/step-parts";
import { useAppearance } from "@/providers/appearance-provider";
import { PromoLeadTypeCreate } from "./promo-lead-type-create";
import { useAuth } from "@/hooks/use-auth";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";

/** Types from the workspace's own list: pick any, or write a new one. */
export function PromoLeadTypesField({
  value,
  onChange,
}: {
  value: string[];
  onChange: (types: string[]) => void;
}) {
  const i18n = useOptionalI18n();
  const v2 = useAppearance().appearance.design === "v2";
  const { workspace } = useAuth();
  const [written, setWritten] = useState("");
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
  const chosen = (type: string) => value.some((item) => same(item, type));
  const toggle = (type: string) =>
    onChange(
      chosen(type)
        ? value.filter((item) => !same(item, type))
        : [...value, type],
    );
  const add = () => {
    const type = written.trim();
    if (type && !chosen(type))
      onChange([...value, types.find((item) => same(item, type)) ?? type]);
    setWritten("");
  };
  const typesLabel = i18n?.t("ads.promo_types") ?? "Types";
  const newType = i18n?.t("ads.promo_new_type") ?? "New type";
  const hint = i18n?.t("ads.promo_types_hint") ?? "Pick a type or write a new one. A creative pinned to a client needs none.";
  const input = <Input
    aria-label={newType}
    placeholder={v2 ? undefined : newType}
    maxLength={40}
    value={written}
    onChange={(event) => setWritten(event.target.value)}
    onBlur={add}
    onKeyDown={(event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      add();
    }}
  />;

  return (
    <FormField label={typesLabel}>
      <div className="space-y-2">
        {types.length ? (
          <div className="flex flex-wrap gap-2">
            {types.map((type) => (
              <button
                key={type}
                type="button"
                aria-pressed={chosen(type)}
                onClick={() => toggle(type)}
                className={`rounded-full border px-3 py-1.5 text-sm ${chosen(type) ? "border-blue-500 bg-blue-600 text-white" : "border-neutral-700 text-neutral-300"}`}
              >
                {catalog.data?.find((item) => same(item.name, type))?.iconPresentation && <IconAvatar icon={catalog.data.find((item) => same(item.name, type))?.iconPresentation} size="xs" decorative plain />}
                {type}
              </button>
            ))}
          </div>
        ) : null}
        {v2 ? <StepField label={newType}>{input}</StepField> : input}
        {v2 && workspaceCan(workspace?.access, "advertising.create") && <PromoLeadTypeCreate onCreated={(name) => {
          if (!chosen(name)) onChange([...value, name]);
        }} />}
        <p className="text-xs text-neutral-400">
          {hint}
        </p>
      </div>
    </FormField>
  );
}
