"use client";

import { useMemo } from "react";
import type { CreateSlot } from "@/hooks/use-create-request";
import { adSaleSeedFromSlot } from "./ad-sale-seed-slot";
import { AdSalesCheckoutDialogs } from "./ad-sales-checkout-dialogs";
import { useAdSaleCheckout, useAdSaleProducts, useAdSaleWindowData } from "./use-ad-sale-window";

/** «Продал рекламу» over any page: the window and the loaders of the sales page, with nothing of the page itself. */
export function AdSaleCreateWindow({ slot, onClose }: { slot: CreateSlot | null; onClose: () => void }) {
  const data = useAdSaleWindowData(true);
  const { me, workspaceTimezone, saleableChannelIds } = data;
  // The slot is an instant; its day and time are read in the workspace timezone, so the window waits for it.
  const seedSlot = useMemo(() => slot && me ? adSaleSeedFromSlot(slot, workspaceTimezone) : null, [slot, me, workspaceTimezone]);
  const productChannelIds = useMemo(
    () => [...new Set([...saleableChannelIds, ...(seedSlot?.channelId ? [seedSlot.channelId] : [])])],
    [saleableChannelIds, seedSlot],
  );
  const productsByChannelId = useAdSaleProducts(productChannelIds, true);
  const { submitAdSale, submitting } = useAdSaleCheckout(seedSlot);
  return (
    <AdSalesCheckoutDialogs
      // The sales page under it keeps a closed window of its own: it must not take this one away.
      modalScope="create-menu"
      adSaleModalOpen={!slot || Boolean(seedSlot)}
      setAdSaleModalOpen={(open) => { if (open === false) onClose(); }}
      accounts={data.accounts}
      onLoadAccounts={data.loadAccounts}
      channels={data.saleableChannels}
      networks={data.saleableNetworks}
      productsByChannelId={productsByChannelId}
      settings={data.settings}
      workspaceTimezone={workspaceTimezone}
      adSaleSeedSlot={seedSlot}
      systemBotConnected={data.systemBot?.connected}
      systemBotUsername={data.systemBot?.botUsername}
      systemBotWorkspaceId={data.systemBot?.currentWorkspaceId}
      submitAdSale={submitAdSale}
      submitting={submitting}
    />
  );
}
