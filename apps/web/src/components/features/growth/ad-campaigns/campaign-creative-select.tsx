"use client";

import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import type { CreativeSection } from "@telegram-system/shared";
import { CustomSelect } from "@/components/ui/primitives";
import { workspaceCreativesApi } from "@/lib/features/workspace/workspace-creatives-api";
import { workspaceCreativeKeys } from "@/lib/query-keys";
import { useAppShellWorkspace } from "@/providers/app-shell-workspace";

const sections: CreativeSection[] = ["good", "attempt", "bad"];

/** Links a campaign to a creative from the encyclopedia so its funnel feeds the creative verdict. */
export function CampaignCreativeSelect({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const workspace = useAppShellWorkspace();
  const workspaceId = workspace?.workspaceId ?? "";
  const results = useQueries({
    queries: sections.map((section) => ({
      queryKey: workspaceCreativeKeys.list(workspaceId, section),
      queryFn: () => workspaceCreativesApi.list(workspaceId, section),
      enabled: Boolean(workspaceId),
    })),
  });
  const options = useMemo(
    () => [
      { value: "", label: "No creative" },
      ...results.flatMap((result) =>
        (result.data?.items ?? []).map((item) => ({ value: item.id, label: item.title })),
      ),
    ],
    [results],
  );
  return (
    <CustomSelect
      value={value ?? ""}
      onChange={(next) => onChange(next || null)}
      options={options}
      placeholder="No creative"
      ariaLabel="Creative"
    />
  );
}
