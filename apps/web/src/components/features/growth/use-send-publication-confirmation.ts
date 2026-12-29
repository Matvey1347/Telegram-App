"use client";

import { useMutation } from "@tanstack/react-query";
import type { PublicationConfirmationDelivery } from "@telegram-system/shared";
import { useAppToast } from "@/providers/toast-provider";
import { useDealText } from "./use-deal-text";

export function useSendPublicationConfirmation(
  send: (id: string) => Promise<PublicationConfirmationDelivery>,
) {
  const { t } = useDealText();
  const { pushToast } = useAppToast();
  return useMutation({
    mutationFn: send,
    onSuccess: ({ status }) =>
      pushToast(t(`dealCard.confirmation.${status}`), status === "SENT" ? "success" : "error"),
    onError: () => pushToast(t("dealCard.confirmation.failed"), "error"),
  });
}
