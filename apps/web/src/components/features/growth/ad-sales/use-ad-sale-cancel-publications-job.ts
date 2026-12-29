"use client";

import { useCallback } from "react";
import { admitAnew, useJobAdmission } from "@/hooks/use-job-admission";
import { telegramAdSalesApi } from "@/lib/api";

/** Takes the unpublished posts of a deal off as a job, whether or not the deal stays open. */
export function useAdSaleCancelPublicationsJob() {
  const admit = useJobAdmission();
  return useCallback(
    (saleId: string) =>
      admit(saleId, admitAnew((key) => telegramAdSalesApi.cancelPublicationsJob(saleId, key))),
    [admit],
  );
}
