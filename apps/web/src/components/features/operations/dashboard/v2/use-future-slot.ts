import { useState } from "react";
import type { CreateSlot } from "@/hooks/use-create-request";
import { channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";

/** A board can stay open past a slot's time, so every press checks the clock again: a missed slot turns past and says why. */
export function useFutureSlot({ calendarNow, timezone, ru, onCreate }: {
  calendarNow: Date; timezone: string; ru: boolean; onCreate: (slot: CreateSlot) => void;
}) {
  const [pressedAt, setPressedAt] = useState<Date | null>(null);
  const [missed, setMissed] = useState("");
  const create = (slot: CreateSlot) => {
    const pressed = new Date();
    if (Date.parse(slot.at) > pressed.getTime()) {
      setMissed("");
      return onCreate(slot);
    }
    setPressedAt(pressed);
    setMissed(channelLocalTime(slot.at, timezone));
  };
  return {
    now: pressedAt && pressedAt > calendarNow ? pressedAt : calendarNow,
    create,
    warning: missed && (ru ? `Время ${missed} уже прошло. Выберите другое.` : `${missed} has already passed. Pick another time.`),
  };
}
