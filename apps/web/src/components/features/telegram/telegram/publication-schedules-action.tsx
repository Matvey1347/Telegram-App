"use client";

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { PublicationSchedulesModal } from "./publication-schedules-modal";
import { useUiText } from "@/i18n/ui-text";

export function PublicationSchedulesAction() {
  const tx = useUiText();
  const [open, setOpen] = useState(false);
  return <>
    <Button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2">
      <CalendarClock size={16} /> {tx("Schedules")}
    </Button>
    {open ? <PublicationSchedulesModal onClose={() => setOpen(false)} /> : null}
  </>;
}
