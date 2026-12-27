"use client";

import { useEffect, useRef, useState } from "react";
import { TooltipBubble } from "@/components/ui/primitives";
import type { ChannelFigures } from "./channel-figures";
import { Meter } from "./channel-parts";
import styles from "./channels-v2.module.css";
import type { ChannelText } from "./use-channel-text";

/** «Spent» and what it went on: hover with a mouse, tap or Enter otherwise. */
type MoneyFigures = Pick<ChannelFigures, "payback" | "currency" | "purchase" | "adSpend">;

function Spend({ figures, text }: { figures: MoneyFigures; text: ChannelText }) {
  const { say, money } = text;
  const { payback, currency, purchase, adSpend } = figures;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const mouse = useRef(false);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  const parts = [["channelsV2.spentAds", adSpend], ["channelsV2.spentPurchase", purchase]] as const;
  return (
    <span ref={root} className={styles.spend}
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setOpen(true); }}
      onPointerLeave={(event) => { if (event.pointerType === "mouse") setOpen(false); }}>
      <button type="button" aria-expanded={open} onBlur={() => setOpen(false)}
        onPointerDown={(event) => { mouse.current = event.pointerType === "mouse"; }}
        onClick={() => { setOpen(mouse.current || !open); mouse.current = false; }}>
        <span className="sr-only">{say("channelsV2.spent")} </span>
        <b data-tone="bad">{money(payback.spent, currency, true)}</b>
      </button>
      {open ? (
        <TooltipBubble side="bottom" align="left">
          <span className={styles.breakdown}>
            <span><span>{say("channelsV2.spent")}</span><b>{money(payback.spent, currency, true)}</b></span>
            {parts.map(([label, value]) => (value > 0 ? <span key={label}><span>{say(label)}</span><b>{money(value, currency, true)}</b></span> : null))}
          </span>
        </TooltipBubble>
      ) : null}
    </span>
  );
}

/** The money of a channel or a network: spent in red and earned in green on one line, the payback across the card, the ads left under it. */
export function ChannelMoneyV2({ figures, text }: { figures: MoneyFigures; text: ChannelText }) {
  const { say, money, num, plural } = text;
  const { payback, currency } = figures;
  const { adsLeft } = payback;
  const known = payback.state === "percent";
  return (
    <span className={styles.money}>
      {payback.spent > 0 || payback.earned != null ? (
        <span className={styles.sums}>
          {payback.spent > 0 ? <Spend figures={figures} text={text} /> : null}
          {payback.earned == null ? null : (
            <span className={styles.earned} title={say("channelsV2.earned")}>
              <span className="sr-only">{say("channelsV2.earned")} </span>
              <b data-tone="good">{money(payback.earned, currency, true)}</b>
            </span>
          )}
        </span>
      ) : null}
      <span className={styles.payLine}>
        <small>{say("channelsV2.payback")}</small>
        <b>{known ? `${num(payback.percent)}%` : say(payback.state === "none" ? "channelsV2.nothingInvested" : "channelsV2.noData")}</b>
      </span>
      {known ? <Meter payback={payback} label={say("channelsV2.payback")} /> : null}
      {known && adsLeft ? (
        <span className={styles.payLine}>
          <small>{say("channelsV2.toBreakEven")}</small>
          <b>{num(adsLeft)} {say(plural(adsLeft, ["channelsV2.adOne", "channelsV2.adFew", "channelsV2.adMany"], ["channelsV2.adOne", "channelsV2.adMany"]) as "channelsV2.adOne")}</b>
        </span>
      ) : null}
    </span>
  );
}
