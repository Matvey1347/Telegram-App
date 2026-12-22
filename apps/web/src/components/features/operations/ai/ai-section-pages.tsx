"use client";
import dynamic from "next/dynamic";
import { AiSection } from "./ai-section";

const AiConfigurationPanel = dynamic(() =>
  import("./ai-configuration").then((module) => module.AiConfigurationPanel),
);

export function AiLimitsPage() {
  return (
    <AiSection active="limits">
      {({ workspaceId }) => (
        <AiConfigurationPanel key={workspaceId} workspaceId={workspaceId} />
      )}
    </AiSection>
  );
}
