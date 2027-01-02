"use client";

import { FormField } from "@/components/ui/primitives";
import { telegramAdSalesApi } from "@/lib/api";
import { useI18n } from "@/providers/i18n-provider";
import { PromoTypeSelect } from "./promo-type-select";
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
  const label = t("ads.promo_types");
  return (
    <FormField label={label}>
      <PromoTypeSelect label={label} emptyLabel={t("common.clear")} value={value} onChange={onChange} />
    </FormField>
  );
}
