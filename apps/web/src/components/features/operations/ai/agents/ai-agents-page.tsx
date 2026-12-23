"use client";
import { AiSection } from "../ai-section";
import { AgentsPanel } from "./agents-panel";

export function AiAgentsPage() {
  return (
    <AiSection active="agents">
      {({ workspaceId }) => (
        <AgentsPanel key={workspaceId} workspaceId={workspaceId} />
      )}
    </AiSection>
  );
}
