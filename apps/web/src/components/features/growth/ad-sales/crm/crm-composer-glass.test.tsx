import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CrmMessageComposer } from "./crm-message-composer";

describe("CRM composer glass bar", () => {
  it("exposes one labelled composer group with attachment control, text field and emoji inside the capsule", () => {
    render(<QueryClientProvider client={new QueryClient()}><CrmMessageComposer workspaceId="w" conversationId="c" sending={false} onSend={vi.fn()}
      extraControls={() => <button type="button">Attach file</button>} /></QueryClientProvider>);
    const group = screen.getByRole("group", { name: "Message composer" });
    const field = screen.getByRole("textbox", { name: "Message text" });
    expect(group).toContainElement(screen.getByRole("button", { name: "Attach file" }));
    expect(group).toContainElement(field);
    const capsule = field.parentElement!;
    expect(capsule).toContainElement(screen.getByRole("button", { name: "Formatting" }));
  });
});
