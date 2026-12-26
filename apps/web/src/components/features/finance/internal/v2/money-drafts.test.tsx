import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { telegramChannelsApi, type Account } from "@/lib/api";
import { RecordMoney } from "./record-money";

const accounts = ["Bank", "Wallet"].map(id => ({ id, name: id, currency: "USD", isActive: true })) as Account[];
const click = (name: string) => fireEvent.click(screen.getByText(name, { selector: "button" }));
const amount = () => screen.getByRole("spinbutton", { name: "Amount" });
const close = vi.fn();
function open(submit = vi.fn()) {
  return render(<QueryClientProvider client={new QueryClient()}>
    <RecordMoney open accounts={accounts} categories={[]} members={[]} onSubmit={submit} onClose={close} />
  </QueryClientProvider>);
}

beforeEach(() => {
  localStorage.clear();
  close.mockClear();
  vi.spyOn(telegramChannelsApi, "select").mockResolvedValue([]);
});

it("closes without asking for automatic defaults", () => {
  open();
  click("Cancel");
  expect(close).toHaveBeenCalledOnce();
});

it.each(["Expense", "Income", "Transfer"])("keeps, resumes and discards a %s draft", kind => {
  const first = open();
  if (kind !== "Expense") fireEvent.click(screen.getAllByRole("button", { name: kind })[0]);
  fireEvent.change(amount(), { target: { value: "16.25" } });
  click("Cancel");
  expect(close).not.toHaveBeenCalled();
  click("Continue editing");
  expect(amount()).toHaveValue(16.25);
  click("Cancel");
  click("Save draft");
  expect(close).toHaveBeenCalledOnce();
  first.unmount();
  const second = open();
  fireEvent.click(screen.getByRole("button", { name: /Continue draft/ }));
  expect(screen.getByRole("button", { name: kind, pressed: true })).toBeVisible();
  expect(amount()).toHaveValue(16.25);
  click("Cancel");
  click("Delete draft");
  second.unmount();
  open();
  expect(amount()).toHaveValue(null);
});


it.each([true, false])("clears a transfer only on successful submit (success=%s)", async success => {
  const submit = vi.fn().mockResolvedValue(success);
  const first = open(submit);
  fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
  fireEvent.change(amount(), { target: { value: "25" } });
  await act(async () => { fireEvent.click(screen.getAllByRole("button", { name: "Transfer" }).at(-1)!); });
  expect(submit).toHaveBeenCalledOnce();
  first.unmount();
  open();
  if (success) expect(amount()).toHaveValue(null);
  else expect(screen.getByRole("button", { name: /Continue draft/ })).toBeVisible();
});

it("resumes on the last tab after carrying the expense across", () => {
  const first = open();
  fireEvent.change(amount(), { target: { value: "12" } });
  fireEvent.click(screen.getByRole("button", { name: "Transfer" }));
  click("Cancel");
  click("Save draft");
  first.unmount();
  open();
  fireEvent.click(screen.getByRole("button", { name: /Continue draft/ }));
  expect(screen.getByRole("spinbutton", { name: "Received" })).toHaveValue(12);
});
