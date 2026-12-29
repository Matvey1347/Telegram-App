import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import type { TelegramAdSale, TelegramAdSaleListItem } from "@telegram-system/shared";
import type { Account, TelegramChannel } from "@/lib/api";
import adSalesRu from "@/i18n/locales/ru/ad-sales/common";
import { AppearanceProvider } from "@/providers/appearance-provider";
import { I18nProvider } from "@/providers/i18n-provider";
import { ToastProvider } from "@/providers/toast-provider";
import "@/components/ui/v2/dialog-test";
import { SaleDetailsModal } from "../ad-sales-sale-details-modal";
import { SalesListV2 } from "./sales-list-v2";

const auth = vi.hoisted(() => ({ access: { isOwner: true, permissionKeys: [] as string[] } }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: auth.access } }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ad-sales/sales" }));
vi.mock("./use-deal-overlaps", () => ({ useDealOverlaps: () => new Map() }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));

const placement = { id: "p", telegramChannelId: "c", scheduledAt: "2030-03-01T10:00:00.000Z", timezone: "UTC", status: "RESERVED",
  agreedPrice: "1200", recommendedPrice: "1500", minimumPrice: "0", paidAllocatedAmount: "300", currency: "UAH" };
const deal = {
  id: "a", advertiserName: "Анна", status: "RESERVED", origin: "DIRECT", settlementCurrency: "UAH", dealKind: "LEADS", leadUnitPrice: "12", leadCount: 100,
  totalAgreedAmount: "1200", totalPaidAmount: "300", outstandingAmount: "900", placements: [placement],
  payments: [{ id: "pay", accountId: "uah", amount: "300", currency: "UAH", paidAt: "2030-02-01T10:00:00.000Z", status: "RECORDED",
    allocations: [{ telegramAdSalePlacementId: "p", amount: "300", currency: "UAH" }] }],
} as unknown as TelegramAdSale;
const accounts = [{ id: "uah", name: "Карта", currency: "UAH", isActive: true }, { id: "usd", name: "Доллары", currency: "USD", isActive: true }] as unknown as Account[];

const wrap = (node: React.ReactNode, locale: "ru" | "en", design: "v2" | "classic" = "v2") => render(
  <AppearanceProvider initialAppearance={{ design, theme: "light" }}><I18nProvider initialLocale={locale} preloadedCatalogs={locale === "ru" ? { "ad-sales/common": adSalesRu } : undefined}>
    <QueryClientProvider client={new QueryClient()}><ToastProvider>{node}</ToastProvider></QueryClientProvider>
  </I18nProvider></AppearanceProvider>);
const open = (locale: "ru" | "en" = "ru", sale = deal, design?: "classic", title = "Город") => wrap(<SaleDetailsModal open sale={sale} onClose={vi.fn()} accounts={accounts}
  channels={[{ id: "c", title }] as unknown as TelegramChannel[]} productsByChannelId={{ c: [] }} settings={undefined} rates={undefined}
  onSave={vi.fn(async () => undefined)} onAction={vi.fn(async () => undefined)} onDeletePayment={vi.fn(async () => undefined)}
  onCreatePayment={vi.fn(async () => undefined)} onChangeCurrency={vi.fn(async () => undefined)} />, locale, design);

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const review = (name: string) => screen.getByRole("region", { name });
/** Everything read by eyes or by a screen reader in the open windows. */
const read = () => screen.getAllByRole("dialog", { hidden: true }).flatMap((dialog) => [dialog.textContent ?? "",
  ...[...dialog.querySelectorAll("[aria-label]")].map((node) => node.getAttribute("aria-label") ?? "")]).join(" ").replace(/\s/g, " ");
beforeEach(() => { auth.access = { isOwner: true, permissionKeys: [] }; });

it("writes hryvnias as «грн» on every screen of the Russian deal", () => {
  open();
  expect(screen.getByRole("heading", { name: /^1\s200грн$/ })).toBeInTheDocument();
  expect(review("Оплата").textContent!.replace(/\s/g, " ")).toMatch(/Пришло300грн.*Осталось900грн/);
  const seen = [read()];
  const visit = (...names: (string | RegExp)[]) => { for (const name of names) { click(name); seen.push(read()); } };
  visit("Изменить: Оплата", /^\+300/);
  expect(screen.getByLabelText("Сумма (грн)")).toHaveValue("300");
  visit("Доллары (USD)");
  expect(screen.getByRole("button", { name: "Сменить на USD" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Оставить грн" })).toBeInTheDocument();
  visit("Назад", /^Город/);
  expect(screen.getByLabelText("Цена (грн)")).toHaveValue("1200");
  visit("Назад", "Назад", "Записать оплату");
  expect(seen.at(-1)).toMatch(/пришло 300грн, осталось 900грн/);
  expect(seen.filter((text) => text.includes("UAH"))).toEqual([]);
});

it("writes «грн» in English too", () => {
  open("en");
  expect(screen.getByRole("heading", { name: "1,200грн" })).toBeInTheDocument();
  expect(read()).not.toContain("UAH");
});

it("shows the channel without the emoji of its title on every screen, and the full title in the classic design", () => {
  const { unmount } = open("ru", deal, undefined, "🔥 Город | Новости 🏙");
  const seen = [read()];
  for (const name of ["Изменить: Где", "Назад", "Изменить: Оплата", /^\+300/]) { click(name); seen.push(read()); }
  for (const text of seen) { expect(text).toContain("Город | Новости"); expect(text).not.toMatch(/🔥|🏙/u); }
  unmount();
  open("ru", deal, "classic", "🔥 Город");
  expect(read()).toContain("🔥 Город");
});

it("writes the sums of the Russian deals list the same way as the window it opens", () => {
  const { container } = wrap(<SalesListV2 channels={[]} loading={false} error={null} page={1} pageSize={20} search="" settings={undefined} rates={undefined}
    onPageChange={vi.fn()} onPageSizeChange={vi.fn()} onSearchChange={vi.fn()} onOpenSale={vi.fn()} onDeleteSale={vi.fn()}
    sales={[deal as unknown as TelegramAdSaleListItem]} />, "ru");
  expect(container.textContent!.replace(/\s/g, " ")).toMatch(/1 200грн/);
  expect(within(container).getByTestId("leads-outstanding")).toHaveTextContent("900грн");
  expect(container).not.toHaveTextContent("UAH");
});

it("does not repeat the placement's state and reports an undetermined advertised channel", () => {
  open();
  expect(review("Где")).toHaveTextContent("Город");
  expect(review("Где")).not.toHaveTextContent(/Состояние|забронировано/);
  expect(review("Пост").textContent).toBe("ПостДобавитьРекламируемканал не определён");
  expect(read()).not.toMatch(/без поста|нет поста|поста пока нет/i);
});

it("shows the linked post as before, and nothing about a post to a member who cannot add one", () => {
  const linked = { ...deal, placements: [{ ...placement, managedPostId: "m", managedPost: { id: "m", title: "Осенняя скидка", status: "SCHEDULED" } }] } as unknown as TelegramAdSale;
  const { unmount } = open("ru", linked);
  expect(review("Пост")).toHaveTextContent(/Изменить.*Осенняя скидка/);
  unmount();
  auth.access = { isOwner: false, permissionKeys: [] };
  open();
  expect(screen.queryByRole("region", { name: "Пост" })).toBeNull();
});

const posted = { managedPostId: "m", managedPost: { id: "m", title: "Пост", status: "SCHEDULED" } };
const failed = { managedPostId: "f", managedPost: { id: "f", title: "Пост", status: "FAILED", lastError: "Forbidden" } };
it.each([
  ["a deal cancelled whole", [{ status: "CANCELLED" }, { status: "CANCELLED" }], "отменено: 2"],
  ["a cancelled deal with one placement", [{ status: "CANCELLED" }], "отменено"],
  ["one out and one waiting", [{ status: "PUBLISHED", publishedAt: "2030-03-01T10:00:00.000Z", telegramPostId: "t" }, posted], "опубликовано: 1, запланировано: 1"],
  ["a refused post apart from a missed run", [failed, { status: "MISSED" }, {}], "публикация не удалась: 1, не вышло: 1"],
  ["only the refused post when the rest is booked", [failed, {}], "публикация не удалась: 1"],
])("tells the states of %s", (_, placements, told) => {
  open("ru", { ...deal, placements: placements.map((state, i) => ({ ...placement, id: `p${i}`, ...state })) } as unknown as TelegramAdSale);
  const rows = [...review("Когда").children].map((row) => row.textContent);
  expect(rows).toContain(`Сейчас${told}`);
  expect(read()).not.toContain("забронировано");
});

it.each([
  ["a run marked as missed without a post, its time passed", { status: "MISSED", scheduledAt: "2020-03-01T10:00:00.000Z" }, "не вышло", "not published"],
  ["a run marked as missed without a post, its time ahead", { status: "MISSED" }, "не вышло", "not published"],
  ["a post that stays in the channel", { status: "PUBLISHED", publishedAt: "2020-03-01T10:00:00.000Z", telegramPostId: "t" }, "опубликовано, без удаления", "published, stays in the channel"],
])("tells the state of the only placement: %s", (_, state, ru, en) => {
  const sale = { ...deal, placements: [{ ...placement, ...state }] } as unknown as TelegramAdSale;
  const { unmount } = open("ru", sale);
  expect([...review("Когда").children].map((row) => row.textContent)).toContain(`Сейчас${ru}`);
  unmount();
  open("en", sale);
  expect([...review("When").children].map((row) => row.textContent)).toContain(`Now${en}`);
});

it("has no «Сейчас» while every one of several placements is only booked", () => {
  open("ru", { ...deal, placements: [placement, { ...placement, id: "q" }] } as unknown as TelegramAdSale);
  expect(review("Когда")).toHaveTextContent("Выход");
  expect(review("Когда")).not.toHaveTextContent("Сейчас");
});
