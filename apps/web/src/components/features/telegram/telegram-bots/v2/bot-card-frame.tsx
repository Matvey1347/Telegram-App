"use client";

import type { ReactNode } from "react";
import { Headphones, Laptop, Server } from "lucide-react";
import type { SupportBotView, TelegramBotRuntimeEnvironment } from "@telegram-system/shared";
import Link from "@/components/navigation/link";
import { CardActionsMenu } from "@/components/ui/card-actions-menu";
import { Tooltip } from "@/components/ui/primitives";
import { Button, Card, SegmentedControl, StatusPill } from "@/components/ui/v2/primitives";
import { Figures } from "./bot-figures";
import type { botStatus } from "./bot-status";
import { useBotText } from "./use-bot-text";

export type BotView = TelegramBotRuntimeEnvironment | "SUPPORT";

/** One bot of the list. With `href` the whole card opens it; the controls stay above that link. */
export function BotCardFrame({ avatar, name, caption, href, menu, view, onView, support, children }: {
  avatar: ReactNode;
  name: string;
  caption: string;
  href?: string;
  menu: ReactNode;
  view: BotView;
  onView: (view: BotView) => void;
  /** Bots without a support bot leave it out. */
  support?: { open: number };
  children: ReactNode;
}) {
  const say = useBotText();
  return (
    <article aria-label={name} className="relative min-w-0">
      <Card className={`flex flex-col gap-4 ${href ? "transition hover:border-neutral-600" : ""}`}>
        <div className="flex items-center gap-3">
          {avatar}
          <div className="min-w-0 flex-1 wrap-anywhere">
            <h2 className="text-[17px] font-[710]">
              {href ? <Link href={href} className="after:absolute after:inset-0 after:rounded-2xl">{name}</Link> : name}
            </h2>
            <p className="text-[13px] text-neutral-500">{caption}</p>
          </div>
          <div className="relative z-10">
            <CardActionsMenu label={say("botsV2.actions", { name })} triggerClassName="nx-more" keyboard>{menu}</CardActionsMenu>
          </div>
        </div>
        {/* On a phone the three tabs fit without scrolling: no icons, tighter labels. */}
        <div className="relative z-10 max-sm:[&_button]:px-2! max-sm:[&_svg]:hidden">
          <SegmentedControl<BotView>
            tabs
            ariaLabel={say("botsV2.views")}
            value={view}
            onChange={onView}
            options={[
              { value: "PRODUCTION", label: say("botsV2.production"), icon: <Server size={16} aria-hidden /> },
              { value: "LOCAL", label: say("botsV2.local"), icon: <Laptop size={16} aria-hidden /> },
              ...(support ? [{ value: "SUPPORT" as const, label: say("botsV2.support", { count: support.open }), icon: <Headphones size={16} aria-hidden /> }] : []),
            ]}
          />
        </div>
        {children}
      </Card>
    </article>
  );
}

export function BotStatusLine({ status, children }: { status: ReturnType<typeof botStatus>; children?: ReactNode }) {
  const say = useBotText();
  const pill = <StatusPill tone={status.tone} value={say(status.label)} />;
  return (
    <div className="relative z-10 flex flex-wrap items-center gap-2 text-[13px] text-neutral-500">
      {status.hint ? <Tooltip content={say(status.hint)}>{pill}</Tooltip> : pill}
      {children}
    </div>
  );
}

export function BotSupportView({ support, onOpen }: { support: SupportBotView; onOpen: () => void }) {
  const say = useBotText();
  return (
    <>
      {support.configured ? null : <p className="text-[13px] text-neutral-500">{say("botsV2.supportOff")}</p>}
      <Figures
        label={say("botsV2.supportOpen")}
        items={[
          { label: say("botsV2.supportOpen"), value: support.open },
          { label: say("botsV2.supportWaiting"), value: support.needsReply },
        ]}
      />
      <Button variant="secondary" className="relative z-10 self-start" onClick={onOpen}>{say("botsV2.openSupport")}</Button>
    </>
  );
}
