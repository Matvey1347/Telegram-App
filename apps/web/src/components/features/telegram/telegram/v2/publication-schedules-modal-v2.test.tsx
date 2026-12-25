import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/providers/i18n-provider";
import ruCommon from "@/i18n/locales/ru/common";
import { PublicationSchedulesModal } from "../publication-schedules-modal";

const appearance = vi.hoisted(() => ({ design: "v2" }));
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
    id: "p", name: "План", iconId: null, iconPresentation: null, timezone: "Europe/Kyiv", isDefault: true, assignedChannelsCount: 9, assignedChannelIds: [],
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    slots: [{ id: "a", title: "Утро", kind: "CONTENT", time: "09:10", position: 0, isActive: true }, { id: "b", title: "День", kind: "AD", time: "14:10", position: 1, isActive: true }],
  }] },
}));

const show = () => render(<QueryClientProvider client={new QueryClient()}>
  <I18nProvider initialLocale="ru" preloadedCatalogs={{ ru: { common: ruCommon } }}><PublicationSchedulesModal onClose={vi.fn()}/></I18nProvider></QueryClientProvider>);
const latin = (node: HTMLElement) => node.textContent!.replaceAll("Europe/Kyiv", "").match(/[A-Za-z]{2,}/g);

beforeEach(() => localStorage.clear());
afterEach(() => { appearance.design = "v2"; });

it("speaks the interface language in the list and the editor, with creation in the header", async () => {
  show();
  expect(await screen.findByText("План")).toBeVisible();
  expect(screen.getByText("Расписания публикаций")).toBeVisible();
  // In the header: before the button that closes the window.
  const create = screen.getByRole("button", { name: "Новое расписание" });
  expect(create.compareDocumentPosition(screen.getByRole("button", { name: "Закрыть диалог" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(screen.getByText("Слотов: 2 · Каналов: 9")).toBeVisible();
  expect(latin(document.body)).toBeNull();
  fireEvent.click(create);
  expect(screen.getByLabelText("Название слота 1")).toHaveValue("Утренний пост");
  expect(screen.getByRole("button", { name: "Сохранить расписание" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Новое расписание" })).toBeNull();
  expect(latin(document.body)).toBeNull();
});

it("leaves the classic window as it was", async () => {
  appearance.design = "classic";
  show();
  expect(await screen.findByText("План")).toBeVisible();
  expect(screen.getByText("Workspace plans")).toBeVisible();
  expect(screen.getByText("2 slots · 9 channels")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "New schedule" })).toHaveLength(1);
});
