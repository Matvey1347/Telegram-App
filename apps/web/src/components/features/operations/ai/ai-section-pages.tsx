"use client";
import dynamic from "next/dynamic";
import { AiSection } from "./ai-section";

const AiConfigurationPanel = dynamic(() =>
  import("./ai-configuration").then((module) => module.AiConfigurationPanel),
);
const AiConnectionsPanel = dynamic(() =>
  import("./ai-connections").then((module) => module.AiConnectionsPanel),
);

export function AiSettingsPage() {
  return (
    <AiSection active="settings">
      {({ workspaceId }) => (
        <AiConnectionsPanel key={workspaceId} workspaceId={workspaceId} />
      )}
    </AiSection>
  );
}

export function AiLimitsPage() {
  return (
    <AiSection active="limits">
      {({ workspaceId }) => (
        <AiConfigurationPanel key={workspaceId} workspaceId={workspaceId} />
      )}
    </AiSection>
  );
}
