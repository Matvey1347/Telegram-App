"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FormField, Input } from "@/components/ui/primitives";
import { promosApi } from "@/lib/api";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** Types from the workspace's own list: pick any, or write a new one. */
export function PromoLeadTypesField({
  value,
  onChange,
  pinned,
}: {
  value: string[];
  onChange: (types: string[]) => void;
  /** A pinned creative needs no type. */
  pinned: boolean;
}) {
  const i18n = useOptionalI18n();
  const [written, setWritten] = useState("");
  const known = useQuery({
    queryKey: ["promos", "lead-types"],
    queryFn: promosApi.leadTypes,
  });
  const same = (a: string, b: string) =>
    a.toLocaleLowerCase("ru") === b.toLocaleLowerCase("ru");
  const types = [
    ...(known.data ?? []),
    ...value.filter((type) => !known.data?.some((item) => same(item, type))),
  ];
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
  const newType = i18n?.t("ads.promo_new_type") ?? "New type";

  return (
    <FormField label={i18n?.t("ads.promo_types") ?? "Types"} required={!pinned}>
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
                {type}
              </button>
            ))}
          </div>
        ) : null}
        <Input
          aria-label={newType}
          placeholder={newType}
          maxLength={40}
          value={written}
          onChange={(event) => setWritten(event.target.value)}
          onBlur={add}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
        />
        <p className="text-xs text-neutral-400">
          {i18n?.t("ads.promo_types_hint") ??
            "Pick a type or write a new one. A creative pinned to a client needs none."}
        </p>
      </div>
    </FormField>
  );
}
