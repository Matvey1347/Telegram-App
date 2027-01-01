import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { PromoLibraryTabs } from "./promo-library-tabs";
import { PromoLeadTypesField } from "./promo-lead-types-field";
import { PromoLeadTypeFilter } from "./promo-library-filter-fields";
import { renderWithI18n as render } from "@/test/render-with-i18n";

const api = vi.hoisted(() => ({ catalog: vi.fn(), capabilities: vi.fn().mockResolvedValue({ color: true, rename: true }), create: vi.fn(), update: vi.fn(), leadTypes: vi.fn() }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2" } }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { access: {} } }) }));
vi.mock("@/lib/features/workspace/workspace-can", () => ({ workspaceCan: () => true }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  promosApi: { leadTypeCatalog: api.catalog, leadTypeCapabilities: api.capabilities, createLeadType: api.create, updateLeadType: api.update, leadTypes: api.leadTypes },
}));
vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ onChange, onPendingChange }: { onChange: (id: string) => void; onPendingChange?: (pending: boolean) => void }) => <>
    <button type="button" onClick={() => onChange("icon-1")}>Choose emoji</button>
    <button type="button" onClick={() => onPendingChange?.(true)}>Start delayed emoji</button>
    <button type="button" onClick={() => { onChange("icon-1"); onPendingChange?.(false); }}>Finish emoji</button>
  </>,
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
    return <><PromoLibraryTabs value="leads" canCreateType onChange={() => {}} />
      <button onClick={() => setShow(!show)}>Toggle promo</button>
      {show && <section aria-label="Promo"><PromoLeadTypesField value={types} onChange={setTypes} /></section>}
      <PromoLeadTypeFilter value={filter} onChange={setFilter} />
    </>;
  }
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Screen /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getAllByRole("button", { name: "Types" })[0]);
  await user.click(screen.getByRole("button", { name: "Add type" }));
  const nameField = screen.getByRole("textbox", { name: "Name" });
  const row = nameField.closest(".nx-icon-name-field");
  expect(row).not.toBeNull();
  expect(within(row as HTMLElement).getByRole("button", { name: "Choose emoji" })).toBeInTheDocument();
  expect(nameField).toBeRequired();
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Travel");
  await user.click(screen.getByRole("button", { name: "Choose emoji" }));
  await user.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(api.create.mock.calls[0]?.[0]).toEqual({ name: "Travel", iconId: "icon-1" }));
  await user.click(screen.getByRole("button", { name: "Close dialog" }));
  await user.click(within(screen.getByRole("region", { name: "Promo" })).getByRole("button", { name: /Types/ }));
  await user.click(await screen.findByRole("button", { name: /^(?!Edit type).*Travel/ }));
  await user.click(screen.getByRole("button", { name: "Close select" }));
  expect(within(screen.getByRole("region", { name: "Promo" })).getByRole("button", { name: /Travel/ })).toHaveTextContent("🌍");
  await user.click(screen.getByRole("button", { name: "Toggle promo" }));
  await user.click(screen.getByRole("button", { name: "Toggle promo" }));
  expect(within(screen.getByRole("region", { name: "Promo" })).getByRole("button", { name: /Travel/ })).toBeInTheDocument();
  await user.click(screen.getAllByRole("button", { name: "Types" }).at(-1)!);
  await user.click(screen.getAllByRole("button", { name: /Travel/ }).at(-1)!);
  expect(screen.getAllByRole("button", { name: "Types" }).at(-1)).toHaveTextContent("Travel");
});

it("does not create a type while its emoji is still being saved", async () => {
  api.create.mockClear();
  render(<QueryClientProvider client={new QueryClient()}><PromoLibraryTabs value="leads" canCreateType onChange={() => {}} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Types" }));
  await user.click(screen.getByRole("button", { name: "Add type" }));
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Travel");
  await user.click(screen.getByRole("button", { name: "Start delayed emoji" }));
  expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  expect(api.create).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Finish emoji" }));
  expect(screen.getByRole("button", { name: "Create" })).toBeEnabled();
});

it("does not offer type creation without advertising create access", () => {
  render(<PromoLibraryTabs value="leads" canCreateType={false} onChange={() => {}} />);
  expect(screen.queryByRole("button", { name: "Types" })).not.toBeInTheDocument();
});

it("selects a returned existing type immediately when created from the promo form", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  api.create.mockResolvedValue({ name: "Travel", iconId: "icon-1" });
  function Form() {
    const [types, setTypes] = useState<string[]>([]);
    return <PromoLeadTypesField value={types} onChange={setTypes} />;
  }
  render(<QueryClientProvider client={new QueryClient()}><Form /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Types/ }));
  await user.click(screen.getByRole("button", { name: "Add type" }));
  await user.type(screen.getByRole("textbox", { name: "Name" }), "travel");
  await user.click(screen.getByRole("button", { name: "Choose emoji" }));
  await user.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(screen.getByRole("button", { name: /Types: Travel/ })).toBeInTheDocument());
});

it("edits an existing type's emoji and color from the list", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null, color: "#ef4444" }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  api.update.mockResolvedValue({ name: "Travel", iconId: "icon-1", color: "#3b82f6" });
  render(<QueryClientProvider client={new QueryClient()}><PromoLeadTypesField value={[]} onChange={vi.fn()} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Types/ }));
  expect((await screen.findByText("Travel")).style.color).toBe("");
  await user.click(await screen.findByRole("button", { name: "Edit type: Travel" }));
  await user.click(screen.getByRole("button", { name: "Choose emoji" }));
  await user.click(screen.getByRole("button", { name: "Blue" }));
  expect(screen.getByRole("button", { name: "Blue" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "No color" }));
  expect(screen.getByRole("button", { name: "No color" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Blue" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.update).toHaveBeenCalledWith({ name: "Travel", iconId: "icon-1", color: "#3b82f6" }));
});

it("updates only the changed field so another user's color is not overwritten", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null, color: "#3b82f6" }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  api.update.mockClear().mockResolvedValue({ name: "Travel" });
  render(<QueryClientProvider client={new QueryClient()}><PromoLeadTypesField value={[]} onChange={vi.fn()} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Types/ }));
  await user.click(await screen.findByRole("button", { name: "Edit type: Travel" }));
  await user.click(screen.getByRole("button", { name: "Choose emoji" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.update).toHaveBeenCalledWith({ name: "Travel", iconId: "icon-1" }));
});

it("does not offer editing until the full type catalog is available", async () => {
  api.catalog.mockImplementation(() => new Promise(() => {}));
  api.leadTypes.mockResolvedValue(["Travel"]);
  render(<QueryClientProvider client={new QueryClient()}><PromoLeadTypesField value={[]} onChange={vi.fn()} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Types/ }));
  expect(await screen.findByRole("button", { name: "Travel" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Edit type: Travel" })).not.toBeInTheDocument();
});

it("keeps creation working while the server is still on the old API", async () => {
  api.capabilities.mockResolvedValueOnce({ color: false, rename: false });
  api.create.mockResolvedValueOnce({ name: "Travel", iconId: null });
  render(<QueryClientProvider client={new QueryClient()}><PromoLibraryTabs value="leads" canCreateType onChange={() => {}} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Types" }));
  await user.click(screen.getByRole("button", { name: "Add type" }));
  await waitFor(() => expect(api.capabilities).toHaveBeenCalled());
  expect(screen.queryByRole("button", { name: "Blue" })).not.toBeInTheDocument();
  await user.type(screen.getByRole("textbox", { name: "Name" }), "Travel");
  await user.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(api.create).toHaveBeenLastCalledWith({ name: "Travel", iconId: null }));
});

it("does not offer editing for an older catalog response", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  render(<QueryClientProvider client={new QueryClient()}><PromoLeadTypesField value={[]} onChange={vi.fn()} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Types/ }));
  expect(await screen.findByRole("button", { name: "Travel" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Edit type: Travel" })).not.toBeInTheDocument();
});

it("shows the type emoji and color in the library filter and selection", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: "i", iconPresentation: { type: "unicode", value: "🌍" }, color: "#3b82f6" }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  function Filter() { const [value, setValue] = useState(""); return <PromoLeadTypeFilter value={value} onChange={setValue} />; }
  render(<QueryClientProvider client={new QueryClient()}><Filter /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Types" }));
  const option = await screen.findByRole("button", { name: /Travel/ });
  expect(option).toHaveTextContent("🌍");
  expect(option.querySelector("[style*='background-color']")).toHaveStyle({ backgroundColor: "rgb(59, 130, 246)" });
  await user.click(option);
  const selected = screen.getByRole("button", { name: "Types" });
  expect(selected).toHaveTextContent("🌍");
  expect(selected.querySelector("[style*='background-color']")).toHaveStyle({ backgroundColor: "rgb(59, 130, 246)" });
});

it("keeps the type color visible in the selected promo field", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null, color: "#3b82f6" }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  render(<QueryClientProvider client={new QueryClient()}><PromoLeadTypesField value={["Travel"]} onChange={vi.fn()} /></QueryClientProvider>);
  await waitFor(() => expect(screen.getByRole("button", { name: /Travel/ }).querySelector("[style*='background-color']")).toHaveStyle({ backgroundColor: "rgb(59, 130, 246)" }));
});

it("opens type management from the promo library", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: "i", iconPresentation: { type: "unicode", value: "🌍" }, color: "#3b82f6" }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  render(<QueryClientProvider client={new QueryClient()}><PromoLibraryTabs value="leads" canCreateType onChange={() => {}} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Types" }));
  expect(await screen.findByText("Travel")).toBeVisible();
  expect(screen.getByText("🌍")).toBeVisible();
  expect(screen.getByText("Travel").parentElement?.querySelector("[style*='background-color']")).toHaveStyle({ backgroundColor: "rgb(59, 130, 246)" });
  expect(screen.getByRole("button", { name: "Edit type: Travel" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Add type" })).toBeVisible();
});

it("keeps the promo selection after a rename in type management", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null, color: null }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  api.update.mockClear().mockResolvedValue({ name: "Journeys" });
  const onChange = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><PromoLeadTypesField value={["Travel"]} onChange={onChange} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Travel/ }));
  await user.click(screen.getByRole("button", { name: "Manage types" }));
  await user.click(await screen.findByRole("button", { name: "Edit type: Travel" }));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Journeys");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(["Journeys"]));
});

it("refreshes promo cards after a type is renamed", async () => {
  let title = "Travel";
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null, color: null }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  api.update.mockImplementationOnce(async () => { title = "Journeys"; return { name: title }; });
  function Cards() {
    const { data } = useQuery({ queryKey: ["promos", "list"], queryFn: async () => title });
    return <section aria-label="Cards">{data}</section>;
  }
  render(<QueryClientProvider client={new QueryClient()}><Cards /><PromoLeadTypesField value={["Travel"]} onChange={vi.fn()} /></QueryClientProvider>);
  const user = userEvent.setup();
  expect(await within(screen.getByRole("region", { name: "Cards" })).findByText("Travel")).toBeVisible();
  await user.click(screen.getByRole("button", { name: /Travel/ }));
  await user.click(await screen.findByRole("button", { name: "Edit type: Travel" }));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Journeys");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await within(screen.getByRole("region", { name: "Cards" })).findByText("Journeys")).toBeVisible();
});

it("opens the same type management window from the promo type selector", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null, color: "#3b82f6" }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  render(<QueryClientProvider client={new QueryClient()}><PromoLeadTypesField value={[]} onChange={vi.fn()} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Types/ }));
  await user.click(screen.getByRole("button", { name: "Manage types" }));
  expect(await screen.findByText("Travel")).toBeVisible();
  expect(screen.getByRole("button", { name: "Edit type: Travel" })).toBeVisible();
});

it("renames an existing type and updates the selected promo value", async () => {
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null, color: null }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  api.update.mockClear().mockResolvedValue({ name: "Journeys" });
  const onChange = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><PromoLeadTypesField value={["Travel"]} onChange={onChange} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Travel/ }));
  await user.click(await screen.findByRole("button", { name: "Edit type: Travel" }));
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.clear(name);
  await user.type(name, "Journeys");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(api.update).toHaveBeenCalledWith({ name: "Travel", newName: "Journeys" }));
  expect(onChange).toHaveBeenCalledWith(["Journeys"]);
});

it("keeps the name read-only until the API supports renaming", async () => {
  api.capabilities.mockResolvedValueOnce({ color: true, rename: false });
  api.catalog.mockResolvedValue([{ name: "Travel", iconId: null, iconPresentation: null, color: null }]);
  api.leadTypes.mockResolvedValue(["Travel"]);
  render(<QueryClientProvider client={new QueryClient()}><PromoLeadTypesField value={[]} onChange={vi.fn()} /></QueryClientProvider>);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Types/ }));
  await user.click(await screen.findByRole("button", { name: "Edit type: Travel" }));
  expect(screen.getByRole("textbox", { name: "Name" })).toBeDisabled();
  expect(await screen.findByRole("button", { name: "Blue" })).toBeEnabled();
});
