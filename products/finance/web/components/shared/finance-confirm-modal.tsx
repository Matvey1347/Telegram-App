"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Modal } from "@consumer-finance/web/components/ui";
import { type FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { useOptionalFinanceFeedback } from "@consumer-finance/web/components/ui/finance-feedback";
import { financeConfirmCopy } from "@consumer-finance/web/components/i18n/confirm";

/**
 * One-click delete/archive (R268): by default there is no dialog, the action
 * runs as soon as `open` turns true, then `onClose` resets the caller's state.
 * `requireConfirmation` keeps the dialog for the irreversible wipe of all data.
 */
export function FinanceConfirmModal(props: ConfirmProps) {
  return props.requireConfirmation ? (
    <ConfirmDialog {...props} />
  ) : (
    <ImmediateAction {...props} />
  );
}

type ConfirmProps = {
  open: boolean;
  locale: FinanceLocale;
  entityName: string;
  actionLabel: string;
  description: string;
  requireConfirmation?: boolean;
  suppressErrorToast?: (error: unknown) => boolean;
  errorMessage?: string;
  onClose: () => void;
  onConfirm: () => void | Promise<unknown>;
};

function ImmediateAction({ open, locale, onClose, onConfirm, suppressErrorToast }: ConfirmProps) {
  const t = financeConfirmCopy(locale);
  const feedback = useOptionalFinanceFeedback();
  const started = useRef(false);
  const latest = useRef({ onClose, onConfirm, feedback, t, suppressErrorToast });
  latest.current = { onClose, onConfirm, feedback, t, suppressErrorToast };
  useEffect(() => {
    if (!open) {
      started.current = false;
      return;
    }
    if (started.current) return;
    started.current = true;
    void (async () => {
      const { onClose: close, onConfirm: run, feedback: fb, t: copy, suppressErrorToast: suppress } = latest.current;
      try {
        await run();
        close();
        fb?.pushToast(copy.confirmDone, "success");
      } catch (error) {
        close();
        if (!suppress?.(error)) fb?.pushToast(copy.confirmError, "error");
      }
    })();
  }, [open]);
  return null;
}

function ConfirmDialog({
  open,
  locale,
  entityName,
  actionLabel,
  description,
  onClose,
  onConfirm,
  suppressErrorToast,
  errorMessage,
}: ConfirmProps) {
  const t = financeConfirmCopy(locale);
  const [pending, setPending] = useState(false);
  const feedback = useOptionalFinanceFeedback();
  const close = onClose;
  const submit = async () => {
    setPending(true);
    try {
      await onConfirm();
      close();
      feedback?.pushToast(t.confirmDone, "success");
    } catch (error) {
      if (!suppressErrorToast?.(error)) feedback?.pushToast(t.confirmError, "error");
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={close}
      loading={pending}
      title={t.confirmAction}
      closeLabel={t.close}
      footer={
        <div className="flex items-end justify-end gap-2">
          <Button variant="cancel" onClick={close}>
            {t.cancel}
          </Button>
          <Button
            variant="danger"
            loading={pending}
            onClick={() => void submit()}
          >
            {pending ? t.confirming : actionLabel}
          </Button>
        </div>
      }
    >
      <p className="mb-2 text-sm text-neutral-300">
        <span className="font-semibold text-white">{entityName}</span>
      </p>
      <p className="text-sm text-amber-300">{description}</p>
      {errorMessage ? <p role="alert" className="text-sm text-rose-300">{errorMessage}</p> : null}
    </Modal>
  );
}
