"use client";

import { useMemo } from "react";
import { LayoutGrid } from "lucide-react";
import type { SupportProduct } from "@telegram-system/shared";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { SegmentedControl } from "@/components/ui/v2/primitives";
import {
  supportNames,
  supportProductIcon,
  SupportPresentationContext,
  useSupportCopy,
} from "../support-presentation";
import { TelegramSupportInbox } from "../telegram-support-inbox";
import { groshlyMark, nexeloqMark } from "./bot-presentation";

// Bare marks: the app icons have a tile that shows inside the chip.
const icons = { NEXELOQ: nexeloqMark, GROSHLY: groshlyMark };

export function SupportInboxV2({ product, onProduct }: {
  product?: SupportProduct;
  onProduct: (product?: SupportProduct) => void;
}) {
  const copy = useSupportCopy();
  const presentation = useMemo(() => ({ copy, icons }), [copy]);
  return (
    <SupportPresentationContext.Provider value={presentation}>
      <TelegramSupportInbox
        product={product}
        onProduct={onProduct}
        collapseEmpty
        renderFilter={(select) => (
          <SegmentedControl<SupportProduct | "ALL">
            ariaLabel={copy.application}
            value={product ?? "ALL"}
            onChange={(next) => select(next === "ALL" ? undefined : next)}
            options={[
              { value: "ALL", label: copy.allApplications, icon: <LayoutGrid size={16} aria-hidden /> },
              ...(["NEXELOQ", "GROSHLY"] as const).map((value) => ({
                value,
                label: supportNames[value],
                icon: <IconAvatar icon={supportProductIcon(value, icons)} decorative bordered={false} size="xs" />,
              })),
            ]}
          />
        )}
      />
    </SupportPresentationContext.Provider>
  );
}
