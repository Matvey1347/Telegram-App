"use client";

import { useQuery } from "@tanstack/react-query";
import { CustomSelect, FormField } from "@/components/ui/primitives";
import { promosApi, telegramAdSalesApi } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { CrmClientField } from "../crm/crm-client-field";
import type { PromoClient } from "./promo-form-model";

const searchClients = (q: string) => telegramAdSalesApi.searchAdvertisers({ q, limit: 20 });
const ignoreContact = () => undefined;

export function PromoClientFilter({ value, onChange }: {
  value: PromoClient | null;
  onChange: (client: PromoClient | null) => void;
}) {
  const { t } = useI18n();
  return (
    <FormField label={t("ads.promo_field_client")}>
      <CrmClientField
        existingOnly={{
          emptyLabel: t("ads.promo_no_client"),
          searchPlaceholder: t("ads.promo_client_search"),
          searchingLabel: t("ads.promo_client_searching"),
        }}
        contact=""
        selectedAdvertiserId={value?.id ?? null}
        selectedClient={value}
        onContactChange={ignoreContact}
        onTelegramChange={ignoreContact}
        onSearchAdvertisers={searchClients}
        onSelect={(client) => onChange(client && {
          id: client.id,
          displayName: client.displayName,
          photoUrl: client.photoUrl ?? null,
        })}
      />
    </FormField>
  );
}

export function PromoLeadTypeFilter({ value, onChange }: {
  value: string;
  onChange: (type: string) => void;
}) {
  const { t } = useI18n();
  const types = useQuery({ queryKey: ["promos", "lead-types"], queryFn: promosApi.leadTypes });
  const label = t("ads.promo_types");
  return (
    <FormField label={label}>
      <CustomSelect
        ariaLabel={label}
        value={value}
        onChange={onChange}
        loading={types.isPending}
        options={[
          { value: "", label: t("common.clear") },
          ...Array.from(new Set([...(types.data ?? []), ...(value ? [value] : [])]),
            (type) => ({ value: type, label: type })),
        ]}
      />
      {types.isError && <p role="alert">{t("common.error.short")}</p>}
    </FormField>
  );
}
