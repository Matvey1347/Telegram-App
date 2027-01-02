"use client";

import { useQuery } from "@tanstack/react-query";
import { CustomSelect } from "@/components/ui/primitives";
import { promosApi } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { PromoTypeBadge, findPromoType, promoTypeKey } from "./promo-type-badge";

export const useLeadTypeCatalog = (enabled = true) =>
  useQuery({ queryKey: ["promos", "lead-type-catalog"], queryFn: promosApi.leadTypeCatalog, enabled });

/** One promo type out of all there are, each as its badge; "" is none. */
export function PromoTypeSelect({ label, emptyLabel, value, disabled, onChange }: {
  label: string; emptyLabel: string; value: string; disabled?: boolean; onChange: (type: string) => void;
}) {
  const { t } = useI18n();
  const types = useQuery({ queryKey: ["promos", "lead-types"], queryFn: promosApi.leadTypes });
  const catalog = useLeadTypeCatalog();
  const names = [...(catalog.data ?? []).map((item) => item.name), ...(types.data ?? []), ...(value ? [value] : [])];
  return <>
    <CustomSelect
      ariaLabel={label}
      value={value}
      onChange={onChange}
      disabled={disabled}
      loading={types.isPending}
      options={[
        { value: "", label: emptyLabel },
        ...names.filter((name, index) => names.findIndex((other) => promoTypeKey(other) === promoTypeKey(name)) === index)
          .map((type) => ({
            value: type,
            label: type,
            labelContent: <PromoTypeBadge name={type} type={findPromoType(catalog.data, type)} />,
          })),
      ]}
    />
    {types.isError && <p role="alert">{t("common.error.short")}</p>}
  </>;
}

/** The badge of a type known by its name only. */
export function PromoTypeMark({ name }: { name: string }) {
  return <PromoTypeBadge name={name} type={findPromoType(useLeadTypeCatalog().data, name)} />;
}
