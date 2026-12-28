"use client";
import dynamic from "next/dynamic";
import { AiSection } from "./ai-section";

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
