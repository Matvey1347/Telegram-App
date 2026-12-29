import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToastProvider } from "@/providers/toast-provider";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { CrmTagCreationProvider, useCrmTagCreation } from "./crm-tag-creation";

vi.mock("@/lib/features/growth/telegram-crm-api", () => ({ telegramCrmApi: { createTag: vi.fn(), updateTag: vi.fn(), deleteTag: vi.fn() } }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2", theme: "light" } }) }));

function Opener() {
  const open = useCrmTagCreation();
  return <button onClick={() => open?.()}>open</button>;
}
async function setup() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><ToastProvider><CrmTagCreationProvider><Opener /></CrmTagCreationProvider></ToastProvider></QueryClientProvider>);
  await userEvent.click(screen.getByText("open"));
  await userEvent.type(screen.getByLabelText("Name"), "VIP");
}
beforeEach(() => vi.clearAllMocks());

describe("CRM tag modal UX", () => {
  it("places the emoji picker beside the name field in v2", async () => {
    await setup();
    const name = screen.getByRole("textbox", { name: "Name" });
    const picker = screen.getByRole("button", { name: "Choose emoji" });
    expect(name.closest(".nx-icon-name-field")).toContainElement(picker);
  });
  it("shows the body loader while saving and closes on success", async () => {
    let finish!: () => void;
    vi.mocked(telegramCrmApi.createTag).mockReturnValue(new Promise((resolve) => { finish = () => resolve({ id: "t", name: "VIP", color: "#38bdf8" } as never); }));
    await setup();
    await userEvent.click(screen.getByRole("button", { name: "Create tag" }));
    expect(await screen.findByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Create tag" })).toBeDisabled();
    expect(screen.queryByText(/Processing|Обработка/)).not.toBeInTheDocument();
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("keeps the window open with the typed name and no loader on failure", async () => {
    vi.mocked(telegramCrmApi.createTag).mockRejectedValue(new Error("boom"));
    await setup();
    await userEvent.click(screen.getByRole("button", { name: "Create tag" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create tag" })).toBeEnabled();
    expect(screen.getByLabelText("Name")).toHaveValue("VIP");
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy");
  });
});
