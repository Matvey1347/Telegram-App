"use client";
import dynamic from "next/dynamic";
import { AiSection } from "./ai-section";

const ContentAgentPanel = dynamic(() =>
  import("./content-agent-panel").then((module) => module.ContentAgentPanel),
);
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

export function AiAgentsPage() {
  return (
    <AiSection active="agents">
      {({ permissions }) => <ContentAgentPanel canManage={permissions.manage} />}
    </AiSection>
  );
}
