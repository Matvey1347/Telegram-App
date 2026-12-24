import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import { renderWithI18n } from "@/test/render-with-i18n";
import type { AdSaleLeadPricing } from "../../ad-sale-lead-fields";
import { LeadStep } from "./price-step";
import { saleProblem } from "./sale-problems";
import type { NewSale } from "./shared";

function Lead({ start }: { start: AdSaleLeadPricing }) {
  const [leadPricing, setLeadPricing] = useState(start), [paymentCurrency, setCurrency] = useState("UAH");
  const sale = { leadPricing, setLeadPricing, paymentCurrency, leadPricingInvalid: false, selectedAdvertiserId: null, advertiserContact: "" } as unknown as NewSale;
  return <>
    <output data-testid="problem">{saleProblem(sale, "lead")}</output>
    <button onClick={() => setCurrency("EUR")}>EUR channel</button>
    <LeadStep sale={sale} />
  </>;
}
const type = (name: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
const problem = () => screen.getByTestId("problem").textContent;

it("does not carry a lead price into another currency until it is entered again", () => {
  renderWithI18n(<Lead start={{ price: "", count: "" }} />);
  type("Price per lead", "50");
  type("Lead count", "20");
  expect(problem()).toBe("");
  fireEvent.click(screen.getByText("EUR channel"));
  expect(problem()).toBe("newSale.problem.leadCurrency");
  type("Lead count", "30");
  expect(problem()).toBe("newSale.problem.leadCurrency");
  type("Price per lead", "1.2");
  expect(problem()).toBe("");
});

it("accepts a price from an older draft that has no currency", () => {
  renderWithI18n(<Lead start={{ price: "50", count: "20" }} />);
  expect(problem()).toBe("");
});
