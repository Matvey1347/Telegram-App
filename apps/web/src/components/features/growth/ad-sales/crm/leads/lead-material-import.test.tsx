import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { LeadMaterialImport, materialRows } from "./lead-material-import";

vi.mock("./lead-copy", () => ({ useLeadText: () => (s: string) => s }));
vi.mock("@/hooks/use-modal-action", () => ({
  useModalAction: () => ({ pending: false, run: vi.fn() }),
}));

const row = {
  externalMessageId: "m1",
  text: "hello",
  date: "2026-01-02",
  time: "09:05",
  messageUrl: "",
};

describe("LeadMaterialImport time control", () => {
  it("renders the shared TimeInput (masked HH:MM text field, not a browser time picker)", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LeadMaterialImport workspace="w" source="s" onClose={() => {}} />
      </QueryClientProvider>,
    );
    const time = screen.getByLabelText("Material 1 time") as HTMLInputElement;
    expect(time.type).toBe("text");
    expect(time.placeholder).toBe("HH:MM");
    expect(time.value).toBe("12:00");
    fireEvent.change(time, { target: { value: "0930" } });
    expect(time.value).toBe("09:30");
  });

  it("keeps the UTC publishedAt contract for the time value", () => {
    expect(materialRows([row])[0]?.publishedAt).toBe("2026-01-02T09:05:00.000Z");
    expect(() => materialRows([{ ...row, time: "9:5" }])).toThrow();
  });
});
