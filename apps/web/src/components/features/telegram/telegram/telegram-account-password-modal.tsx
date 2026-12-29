"use client";

import { useMutation } from "@tanstack/react-query";
import { useId } from "react";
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

export function TelegramAccountPasswordModal({
  open,
  account,
  onClose,
  onDone,
  pushToast,
}: {
  open: boolean;
  account: TelegramUserAccount | null;
  onClose: () => void;
  onDone: () => void;
  pushToast: (message: string, tone?: ToastTone) => void;
}) {
  const tx = useUiText();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ password: string }>();
  const formId = useId();
  const mutation = useMutation({
    mutationFn: (password: string) =>
      telegramUserAccountsApi.confirmPassword(String(account?.id), password),
    onSuccess: () => {
      pushToast(tx("Account connected."), "success");
      onDone();
    },
    onError: (error: unknown) => pushToast(errorMessage(error, tx("Failed to confirm password.")), "error"),
  });
  if (!account) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tx("2FA password: {label}", { label: account.label })}
      loading={mutation.isPending}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>
            {tx("Cancel")}
          </Button>
          <Button type="submit" form={formId} loading={mutation.isPending}>
            {tx("Confirm")}
          </Button>
        </div>
      }
    >
      <form
        id={formId}
        className="space-y-3"
        onSubmit={handleSubmit((values) => mutation.mutate(values.password))}
      >
        <FormField
          label={tx("Password")}
          required
          error={errors.password ? tx("Required field") : undefined}
        >
          <Input
            type="password"
            {...register("password", { required: true })}
          />
        </FormField>
      </form>
    </Modal>
  );
}
