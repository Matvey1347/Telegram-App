"use client";

import { useState } from "react";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { StepHint } from "@/components/ui/v2/step-parts";
import { useDealText } from "../../use-deal-text";
import { NestedWindow } from "./nested-window";

/** The question before something that cannot be undone. It sits over the deal and takes Escape for itself. */
export function AskWindow({ open = true, title, text, hint, onConfirm, onClose }: {
  open?: boolean; title: string; text: string; hint?: string; onConfirm: () => Promise<void>; onClose: () => void;
}) {
  const { t } = useDealText();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const confirm = async () => {
    setRunning(true);
    setError("");
    try {
      await onConfirm();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("dealCard.error.save"));
    } finally { setRunning(false); }
  };
  return <NestedWindow><Modal open={open} loading={running} title={title} closeLabel={t("dealCard.back")} onClose={onClose}
    footer={<Button variant="danger" className="w-full" loading={running} onClick={() => void confirm()}>{title}</Button>}>
    <p className="text-[15px]">{text}</p>
    {hint && <StepHint>{hint}</StepHint>}
    {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
  </Modal></NestedWindow>;
}
