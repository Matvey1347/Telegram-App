"use client";

import { CustomSelect } from "@/components/ui/primitives";
import { useWorkspaceCreativeOptions } from "@/hooks/use-workspace-creative-options";

/** Links a campaign to a creative from the encyclopedia so its funnel feeds the creative verdict. */
export function CampaignCreativeSelect({
  value,
  onChange,
  noCreativeLabel = "No creative",
  creativeLabel = "Creative",
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  noCreativeLabel?: string;
  creativeLabel?: string;
}) {
  const { items } = useWorkspaceCreativeOptions();
  const options = [
    { value: "", label: noCreativeLabel },
    ...items.map((item) => ({ value: item.id, label: item.title })),
  ];
  return (
    <CustomSelect
      value={value ?? ""}
      onChange={(next) => onChange(next || null)}
      options={options}
      placeholder={noCreativeLabel}
      ariaLabel={creativeLabel}
    />
  );
}
