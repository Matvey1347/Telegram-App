"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, Trash2, Upload } from "lucide-react";
import { Button, Card } from "@consumer-finance/web/components/ui";
import { consumerFinanceApi } from "@consumer-finance/web/lib/api/consumer-finance-api";
import { isFinanceImportInProgress } from "@consumer-finance/web/lib/api/finance-import-error";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import { FinanceConfirmModal } from "@consumer-finance/web/components/shared/finance-confirm-modal";
import { type FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeSettingsCopy } from "@consumer-finance/web/components/i18n/settings";
import { FinanceImportModal } from "@consumer-finance/web/components/shared/finance-import-modal";
import { FinancePortabilityHistory } from "@consumer-finance/web/components/portability/finance-portability-history";

export function FinancePrivacy({
  botId,
  locale,
  allowDataDeletion = true,
}: {
  botId: string;
  locale: FinanceLocale;
  allowDataDeletion?: boolean;
}) {
  const t = financeSettingsCopy(locale);
  const client = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const exportMutation = useMutation({
    mutationFn: () => consumerFinanceApi.exportData(botId),
    onSuccess: (data) => {
      const link = document.createElement("a");
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      link.href = url;
      link.download = "finance-export.json";
      link.click();
      URL.revokeObjectURL(url);
      void client.invalidateQueries({
        queryKey: consumerFinanceKeys.portabilityHistory(botId),
      });
    },
  });
  const deleteMutation = useMutation({
    mutationFn: () => consumerFinanceApi.deleteData(botId),
    onSuccess: () => {
      client.removeQueries({ queryKey: consumerFinanceKeys.root(botId) });
      window.location.reload();
    },
  });

  return (
    <Card>
      <h2 className="font-medium">{t.dataPrivacy}</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={exportMutation.isPending}
          onClick={() => exportMutation.mutate()}
        >
          <Download aria-hidden size={16} />
          {exportMutation.isPending ? t.exportingData : t.exportData}
        </Button>
        <Button variant="secondary" onClick={() => setImportOpen(true)}>
          <Upload aria-hidden size={16} />
          {t.importData}
        </Button>
        {allowDataDeletion ? (
          <Button variant="danger" onClick={() => { deleteMutation.reset(); setConfirmDelete(true); }}>
            <Trash2 aria-hidden size={16} />
            {t.deleteAllData}
          </Button>
        ) : null}
      </div>
      {exportMutation.isError ? (
        <p className="mt-2 text-sm text-[#a74343]">{t.exportError}</p>
      ) : null}
      {deleteMutation.isError && !isFinanceImportInProgress(deleteMutation.error) ? (
        <p className="mt-2 text-sm text-[#a74343]">{t.deleteDataError}</p>
      ) : null}
      {allowDataDeletion ? (
        <FinanceConfirmModal
          open={confirmDelete}
          requireConfirmation
          locale={locale}
          suppressErrorToast={isFinanceImportInProgress}
          errorMessage={isFinanceImportInProgress(deleteMutation.error)
            ? financeTransactionsCopy(locale).regularPaymentImportInProgress : undefined}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => deleteMutation.mutateAsync()}
          entityName={t.deleteAllDataConfirmation}
          actionLabel={t.deleteAllData}
          description={t.deleteAllDataDescription}
        />
      ) : null}
      <FinanceImportModal
        open={importOpen}
        botId={botId}
        locale={locale}
        onResume={() => setImportOpen(true)}
        onClose={() => setImportOpen(false)}
      />
      <FinancePortabilityHistory botId={botId} locale={locale} />
    </Card>
  );
}
