"use client";
import { EmptyState } from "@/components/ui/feedback-states";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { AiSection } from "../ai-section";

/** Channel posts are written in AI Posting; this tab only holds the agents themselves. */
export function AiAgentsPage() {
  const ru = useOptionalI18n()?.locale === "ru";
  return (
    <AiSection active="agents">
      {() => <EmptyState text={ru ? "Агентов пока нет." : "No agents yet."} />}
    </AiSection>
  );
}
