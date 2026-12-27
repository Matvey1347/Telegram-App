"use client";

import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { Button, FormField, Input, Modal } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

export function ImportChannelModal({
  open,
  onClose,
  onSubmit,
  isSubmitting,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: string) => void;
  isSubmitting: boolean;
}) {
  const tx = useUiText();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<{ input: string }>({ defaultValues: { input: "" } });
  // Typed input stays after a failed import; it is cleared only once the modal closes.
  useEffect(() => {
    if (!open) reset({ input: "" });
  }, [open, reset]);
  return (
    <Modal open={open} onClose={onClose} title={tx("Import")} loading={isSubmitting}>
      <form
        className="space-y-3"
        onSubmit={handleSubmit((values) => onSubmit(values.input))}
      >
        <FormField
          label={tx("Username, Telegram link, invite link or exact title")}
          required
          error={errors.input ? tx("Required field") : undefined}
        >
          <Input
            placeholder={tx("@channel, https://t.me/channel, https://t.me/+invite or Channel title")}
            {...register("input", {
              required: true,
              validate: (value) =>
                String(value || "").trim().length > 0 || tx("Required field"),
              maxLength: 300,
            })}
          />
        </FormField>
        <p className="text-xs leading-5 text-slate-400">
          {tx("Private invite links may join the channel using the connected Telegram account. Private channels cannot be found by title unless the account already has access.")}
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={onClose}>
            {tx("Cancel")}
          </Button>
          <Button type="submit" loading={isSubmitting}>
            {tx("Import")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
