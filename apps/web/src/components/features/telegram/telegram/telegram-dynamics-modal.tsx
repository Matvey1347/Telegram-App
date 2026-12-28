"use client";

import type { ReactNode } from "react";
import { Modal } from "@/components/ui/primitives";
import { useWindowText } from "./use-window-text";

export function TelegramDynamicsModal({
  open,
  onClose,
  title,
  leadingHeaderAction,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  leadingHeaderAction?: ReactNode;
  children: ReactNode;
}) {
  const { v2 } = useWindowText();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="xl"
      stableHeight={v2}
      leadingHeaderAction={leadingHeaderAction}
    >
      {children}
    </Modal>
  );
}
