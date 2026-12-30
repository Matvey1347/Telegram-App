import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider, useI18n } from "@/providers/i18n-provider";
import ruCommon from "@/i18n/locales/ru/common";
import { PublicationSchedulesModal } from "../publication-schedules-modal";

const appearance = vi.hoisted(() => ({ design: "v2" }));
const fixture = vi.hoisted(() => ({ name: "План" }));
vi.mock("@/providers/appearance-provider", async (original) => ({
  ...(await original<typeof import("@/providers/appearance-provider")>()),
  useAppearance: () => ({ appearance }),
}));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/hooks/use-workspace-timezone", () => ({ useWorkspaceTimezone: () => "Europe/Kyiv" }));
vi.mock("@/components/icons/icon-picker", () => ({ IconPicker: ({ buttonLabel }: { buttonLabel: string }) => <button>{buttonLabel}</button> }));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  telegramPublicationSchedulesApi: { list: async () => [{
    id: "p", name: fixture.name, iconId: null, iconPresentation: null, timezone: "Europe/Kyiv", isDefault: true, assignedChannelsCount: 9, assignedChannelIds: [],
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    slots: [{ id: "a", title: "Утро", kind: "CONTENT", time: "09:10", position: 0, isActive: true }, { id: "b", title: "День", kind: "AD", time: "14:10", position: 1, isActive: true }],
  }] },
}));

const show = (extra?: ReactNode) => render(<QueryClientProvider client={new QueryClient()}>
  <I18nProvider initialLocale="ru" preloadedCatalogs={{ common: ruCommon }}><PublicationSchedulesModal onClose={vi.fn()}/>{extra}</I18nProvider></QueryClientProvider>);
const latin = (node: HTMLElement) => node.textContent!.replaceAll("Europe/Kyiv", "").match(/[A-Za-z]{2,}/g);

beforeEach(() => { localStorage.clear(); fixture.name = "План"; });
afterEach(() => { appearance.design = "v2"; });

it("keeps schedule actions in a shrinkable mobile grid for a long name", async () => {
  fixture.name = "ZZ-9934-20261229 Проверка длинного названия расписания";
  show();
  const name = await screen.findByText(fixture.name);
  const card = name.closest(".space-y-3")!;
  expect(card.parentElement).toHaveClass("grid-cols-1");
  expect(screen.getByRole("button", { name: `Изменить: ${fixture.name}` })).toBeVisible();
  expect(screen.getByRole("button", { name: `Удалить: ${fixture.name}` })).toBeVisible();
});

it("speaks the interface language in the list and the editor, with creation in the header", async () => {
  show();
  expect(await screen.findByText("План")).toBeVisible();
  expect(screen.getByText("Расписания публикаций")).toBeVisible();
  // In the header: before the button that closes the window.
  const create = screen.getByRole("button", { name: "Новое расписание" });
  expect(screen.getByText("Новое расписание")).not.toHaveClass("hidden");
  expect(create.compareDocumentPosition(screen.getByRole("button", { name: "Закрыть диалог" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.getByText("Слотов: 2 · Каналов: 9")).toBeVisible();
  expect(latin(document.body)).toBeNull();
  fireEvent.click(create);
  expect(screen.getByLabelText("Название слота 1")).toHaveValue("Утренний пост");
  expect(screen.getByRole("button", { name: "Сохранить расписание" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Новое расписание" })).toBeNull();
  expect(latin(document.body)).toBeNull();
});

it("does not save an untouched new schedule as a draft when the interface language changes", async () => {
  const Switch = () => { const { setLocale } = useI18n(); return <button onClick={() => void setLocale("en")}>switch</button>; };
  show(<Switch/>);
  fireEvent.click(await screen.findByRole("button", { name: "Новое расписание" }));
  fireEvent.click(screen.getByText("switch"));
  expect(await screen.findByRole("button", { name: "Save schedule" })).toBeVisible();
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/Утренний пост|Morning post/);
  // Typing a name still makes it a draft.
  fireEvent.change(screen.getByPlaceholderText("Main publication plan"), { target: { value: "Plan B" } });
  await waitFor(() => expect(JSON.stringify({ ...localStorage })).toContain("Plan B"));
});

it("speaks Russian in the classic window too", async () => {
  appearance.design = "classic";
  show();
  expect(await screen.findByText("План")).toBeVisible();
  expect(screen.getByText("Планы рабочего пространства")).toBeVisible();
  expect(screen.getByText("Слотов: 2 · Каналов: 9")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Новое расписание" })).toHaveLength(1);
});
