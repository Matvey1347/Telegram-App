// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CurrencyAmountInput } from "../currency-amount-input";
import { CustomSelect, DateInput, FormField, Input, Select, Textarea, TimeInput } from "../primitives";

const noop = () => undefined;
const fields = {
  text: <Input />,
  area: <Textarea />,
  select: <Select value="a" onChange={noop}><option value="a">A</option></Select>,
  custom: <CustomSelect value="a" onChange={noop} options={[{ value: "a", label: "A" }]} />,
  date: <DateInput value="" onChange={noop} />,
  time: <TimeInput />,
  money: <CurrencyAmountInput currency="UAH" currencies={["UAH", "USD"]} onCurrencyChange={noop} />,
  wrapped: <div><CustomSelect value="a" onChange={noop} options={[{ value: "a", label: "A" }]} /><p>Hint</p></div>,
};

it("puts the label of every form field in the line of its border, only in the new design", async () => {
  const chrome = [process.env.QA_CHROMIUM_EXECUTABLE, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path));
  if (!chrome) throw new Error("Chrome is required for the field layout test; set QA_CHROMIUM_EXECUTABLE");
  const { chromium } = createRequire(resolve(process.cwd(), "../../package.json"))("playwright-core");
  const css = readFileSync(resolve(process.cwd(), "src/app/(internal)/nexeloq-v2/components.css"), "utf8");
  const html = Object.entries({ ...fields, chips: <div><button type="button">One</button></div>, chipsAndField: <div><p><button type="button">One</button></p><Input /></div> }).map(([id, control]) =>
    `<section id="${id}">${renderToStaticMarkup(<FormField label="Name" required error="Wrong">{control}</FormField>)}</section>`).join("");
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    const measure = async (design: string) => {
      await page.setContent(`<html ${design}><style>*{box-sizing:border-box;margin:0}.block{display:block}.relative{position:relative}.border{border:1px solid}${css}</style><body>${html}</body></html>`);
      return page.evaluate(() => Object.fromEntries([...document.querySelectorAll("section")].map(section => {
        const label = section.querySelector(".nx-form-label")!.getBoundingClientRect();
        const control = section.querySelector("[data-field], textarea, button")!.getBoundingClientRect();
        return [section.id, Math.round(control.top - (label.top + label.height / 2))];
      }))) as Promise<Record<string, number>>;
    };
    const framed = await measure('data-design="v2"');
    for (const id of Object.keys(fields)) expect(Math.abs(framed[id]), id).toBeLessThanOrEqual(1);
    // A group of buttons has no border of its own: its label stays above it.
    expect(framed.chips).toBeGreaterThan(4);
    expect(framed.chipsAndField).toBeGreaterThan(4);
    // The hint in a label is clickable, the text of the label lets the click through to the field.
    await page.setContent(`<html data-design="v2"><style>${css}</style><body>${renderToStaticMarkup(<FormField label={<>Name <button type="button">?</button></>}><Input /></FormField>)}</body></html>`);
    expect(await page.evaluate(() => {
      const box = document.querySelector(".nx-form-label button")!.getBoundingClientRect();
      return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.textContent;
    })).toBe("?");
    for (const [id, gap] of Object.entries(await measure(""))) expect(gap, id).toBeGreaterThan(4);
  } finally {
    await browser.close();
  }
}, 30_000);
