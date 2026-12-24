"use client";
import dynamic from "next/dynamic";
import { AiSection } from "./ai-section";

const AiConnectionsPanel = dynamic(() =>
  import("./ai-connections").then((module) => module.AiConnectionsPanel),
);

const AiMonthlyLimit = dynamic(() =>
  import("./ai-monthly-limit").then((module) => module.AiMonthlyLimit),
);

/** Limits as a page of their own; only the new design links to it. */
export function AiLimitsPage() {
  return (
    <AiSection active="limits">
      {({ workspaceId }) => (
        <AiMonthlyLimit key={workspaceId} workspaceId={workspaceId} />
      )}
    </AiSection>
  );
}

export function AiSettingsPage() {
  return (
    <AiSection active="settings">
      {({ workspaceId }) => (
        <AiConnectionsPanel key={workspaceId} workspaceId={workspaceId} />
      )}
    </AiSection>
  );
}
