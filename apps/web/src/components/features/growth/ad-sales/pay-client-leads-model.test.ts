import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { expect, it } from "vitest";
import { agreedLine, MAX_PAID_DEALS, payClientLeads, payingClients, splitClientLeadCount } from "./pay-client-leads-model";

const deal = (id: string, more = {}) => ({ id, advertiserId: "c", advertiserName: "Ann", totalPaidAmount: "0", ...more }) as TelegramAdSaleListItem;
const line = { price: "", count: "", paidAmount: 0 };

it("distributes one count equally, with the remainder first and no lost cents", () => {
  expect(splitClientLeadCount([deal("a"), deal("b"), deal("c")], "7", "2,35")).toEqual([
    { saleId: "a", count: 3, unitPrice: 2.35 },
    { saleId: "b", count: 2, unitPrice: 2.35 },
    { saleId: "c", count: 2, unitPrice: 2.35 },
  ]);
  expect(splitClientLeadCount([deal("a")], "1", "0,07")).toEqual([{ saleId: "a", count: 1, unitPrice: 0.07 }]);
  expect(splitClientLeadCount([deal("a"), deal("b")], "1", "7")).toBeNull();
});

it.each(["10000", "9999999.97", "0,07"])("splits %s without losing a cent", typed => {
  const deals = [deal("a"), deal("b"), deal("c")], pay = payClientLeads(deals, { a: line, b: line, c: line }, "total", typed);
  const cents = Object.values(pay.amounts).reduce((sum, amount) => sum + Math.round(amount * 100), 0);
  expect(cents).toBe(Math.round(Number(typed.replace(",", ".")) * 100));
  expect(pay.sales).toEqual(deals.map(({ id }) => ({ saleId: id, amount: pay.amounts[id], paidAmount: 0 })));
});

it.each(["", "0", "-1", "abc", "1.005", "0.01"])("does not take %j for two deals", typed =>
  expect(payClientLeads([deal("a"), deal("b")], { a: line, b: line }, "total", typed).sales).toBeNull());

it("needs a price and a whole count of every ticked deal", () => {
  const deals = [deal("a"), deal("b")], good = { price: "1,1", count: "3", paidAmount: 0 };
  expect(payClientLeads(deals, { a: good, b: { ...good, count: "1.5" } }, "count", "").sales).toBeNull();
  expect(payClientLeads(deals, { a: good }, "count", "")).toMatchObject({ totalCents: 330, sales: [{ saleId: "a", count: 3, unitPrice: 1.1 }] });
});

it("takes no more deals than the server does", () => {
  const deals = Array.from({ length: MAX_PAID_DEALS + 1 }, (_, i) => deal(`d${i}`));
  expect(payClientLeads(deals, Object.fromEntries(deals.map(({ id }) => [id, line])), "total", "500").sales).toBeNull();
});

it("lists clients who owe first, and gives a paid deal no count of its own", () => {
  const paid = deal("p", { advertiserId: null, advertiserName: "Abe", totalPaidAmount: "5", leadCount: 9, leadUnitPrice: "2.50" });
  expect(payingClients([paid, deal("a"), deal("b")]).map(({ name, unpaid }) => [name, unpaid])).toEqual([["Ann", 2], ["Abe", 0]]);
  expect(agreedLine(paid)).toEqual({ price: "2.5", count: "", paidAmount: 5 });
});
