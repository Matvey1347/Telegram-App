"use client";

import { createContext, Suspense, useContext, type ReactNode } from "react";
import { ModalContent, ModalFrame } from "@/components/ui/v2/modal";
import { Skeleton } from "@/components/ui/feedback-states";
import { useDealText } from "../../use-deal-text";

const Hosted = createContext(false);

/** Home opens the frame before the editor bundle arrives. Other entry points already have the editor. */
export function LazyDealSheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return <ModalFrame open stableHeight>
    <Suspense fallback={<DealCardLoading onClose={onClose} />}>
      <Hosted.Provider value>{children}</Hosted.Provider>
    </Suspense>
  </ModalFrame>;
}

export function DealSheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const loading = <DealCardLoading onClose={onClose} />;
  if (useContext(Hosted)) return <Hosted.Provider value={false}>{children ?? loading}</Hosted.Provider>;
  return <ModalFrame open stableHeight>{children ?? loading}</ModalFrame>;
}

function DealCardLoading({ onClose }: { onClose: () => void }) {
  const { t } = useDealText();
  return <ModalContent onClose={onClose} title={t("dealCard.title")} closeLabel={t("dealCard.close")}>
    <div role="status" aria-label={t("dealCard.loading")} className="space-y-3 motion-reduce:[&>*]:animate-none">
      <Skeleton className="mx-auto size-16 rounded-full" />
      <Skeleton className="mx-auto h-5 w-32" />
      <Skeleton className="mx-auto h-10 w-44" />
      <Skeleton className="h-12 w-full rounded-xl" />
      {[0, 1, 2].map((row) => <Skeleton key={row} className="h-14 w-full rounded-xl" />)}
    </div>
  </ModalContent>;
}
