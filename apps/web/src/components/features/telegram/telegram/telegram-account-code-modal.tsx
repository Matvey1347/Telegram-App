"use client";

import { useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import type { TelegramUserAccount } from "@/lib/api";
import { telegramUserAccountsApi } from "@/lib/api";
import { Button, FormField, Input, Modal } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

type ToastTone = "success" | "error" | "info" | "loading";

function errorMessage(error: unknown, fallback: string) {
  const responseError = error as { response?: { data?: { message?: string } } };
  return responseError.response?.data?.message || fallback;
}

export function TelegramAccountCodeModal({
  open,
  account,
  onClose,
  onDone,
  onNeedPassword,
  onResend,
  onSendSms,
  showSmsFallback,
  isResending,
  pushToast,
}: {
  open: boolean;
  account: TelegramUserAccount | null;
  onClose: () => void;
  onDone: () => void;
  onNeedPassword: () => void;
  onResend: () => void;
  onSendSms: () => void;
  showSmsFallback: boolean;
  isResending: boolean;
  pushToast: (message: string, tone?: ToastTone) => void;
}) {
  const tx = useUiText();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ code: string }>();
  const mutation = useMutation({
    mutationFn: (code: string) =>
      telegramUserAccountsApi.confirmCode(String(account?.id), code),
    onSuccess: (response: { status?: string }) => {
      if (response.status === "needs_password") {
        onNeedPassword();
        return;
      }
      pushToast(tx("Account connected."), "success");
      onDone();
    },
    onError: (error: unknown) => pushToast(errorMessage(error, tx("Failed to confirm code.")), "error"),
  });
  if (!account) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      loading={isResending || mutation.isPending}
      title={tx("Enter code: {label}", { label: account.label })}
    >
      <form
        className="space-y-3"
        onSubmit={handleSubmit((values) => mutation.mutate(values.code))}
      >
        <FormField
          label={tx("Code")}
          required
          error={errors.code ? tx("Required field") : undefined}
        >
          <Input {...register("code", { required: true })} />
        </FormField>
        <p className="text-xs text-slate-400">
          {tx("Check the official Telegram service chat on an already authorized device. If no code arrived, request another one below.")}
        </p>
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            type="button"
            disabled={isResending}
            onClick={onResend}
          >
            {isResending ? tx("Sending…") : tx("Send code again")}
          </Button>
          {showSmsFallback ? (
            <Button
              variant="secondary"
              type="button"
              disabled={isResending}
              onClick={onSendSms}
            >
              {tx("Send via SMS")}
            </Button>
          ) : null}
          <Button variant="secondary" type="button" onClick={onClose}>
            {tx("Cancel")}
          </Button>
          <Button type="submit" loading={mutation.isPending}>
            {mutation.isPending ? tx("Confirming…") : tx("Confirm")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
