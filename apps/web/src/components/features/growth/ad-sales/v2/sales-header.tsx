"use client";

import { PageHeader } from "@/components/ui/v2/primitives";
import { SellAction } from "./sell-action";

/** The v2 title row holds the button at every width; the shared header stacks it under the title on a phone. */
export function SalesHeader({ title, subtitle, onCreate }: { title: string; subtitle: string; onCreate: () => void }) {
  return <div className="mb-5">
    <PageHeader title={title} subtitle={subtitle} action={<SellAction onClick={onCreate} />} />
  </div>;
}
