import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { PromoLibraryTabs } from "./promo-library-tabs";
import { PromoLeadTypesField } from "./promo-lead-types-field";
import { PromoLeadTypeFilter } from "./promo-library-filter-fields";
import { renderWithI18n as render } from "@/test/render-with-i18n";

const api = vi.hoisted(() => ({ catalog: vi.fn(), create: vi.fn(), leadTypes: vi.fn() }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2" } }) }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  promosApi: { leadTypeCatalog: api.catalog, createLeadType: api.create, leadTypes: api.leadTypes },
}));
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ onChange }: { onChange: (id: string) => void }) =>
    <button type="button" onClick={() => onChange("icon-1")}>Choose emoji</button>,
}));

it("creates a named type with an emoji and makes it selectable for a promo", async () => {
  let created = false;
  api.catalog.mockImplementation(async () => created ? [{ name: "Travel", iconId: "icon-1", iconPresentation: { type: "unicode", value: "🌍", name: "Globe" } }] : []);
  api.leadTypes.mockResolvedValue([]);
  api.create.mockImplementation(async () => { created = true; return { name: "Travel", iconId: "icon-1" }; });
  function Screen() {
    const [types, setTypes] = useState<string[]>([]);
    const [show, setShow] = useState(true);
    const [filter, setFilter] = useState("");
    return <><PromoLibraryTabs value="leads" onChange={() => {}} />
      <button onClick={() => setShow(!show)}>Toggle promo</button>
      {show && <section aria-label="Promo"><PromoLeadTypesField value={types} onChange={setTypes} /></section>}
      <PromoLeadTypeFilter value={filter} onChange={setFilter} />
    </>;
  }
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Screen /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Create type" }));
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Travel");
  await user.click(screen.getByRole("button", { name: "Choose emoji" }));
  await user.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(api.create.mock.calls[0]?.[0]).toEqual({ name: "Travel", iconId: "icon-1" }));
  await user.click(await screen.findByRole("button", { name: /Travel/ }));
  expect(screen.getByRole("button", { name: /Travel/ })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: /Travel/ })).toHaveTextContent("🌍");
  await user.click(screen.getByRole("button", { name: "Toggle promo" }));
  await user.click(screen.getByRole("button", { name: "Toggle promo" }));
  expect(within(screen.getByRole("region", { name: "Promo" })).getByRole("button", { name: /Travel/ })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Types" }));
  await user.click(screen.getAllByRole("button", { name: /Travel/ }).at(-1)!);
  expect(screen.getByRole("button", { name: "Types" })).toHaveTextContent("Travel");
});
