import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const prisma = resolve(__dirname, "../../../../../apps/api/prisma");
const schema = readFileSync(resolve(prisma, "schema.prisma"), "utf8");
const migration = readFileSync(
  resolve(
    prisma,
    "migrations/20261213100000_add_finance_debt_growth/migration.sql",
  ),
  "utf8",
);
const model = (name: string) =>
  schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? "";

describe("FinanceDebtGrowth storage contract", () => {
  it("links one transaction to one debt per growth, scoped to the profile", () => {
    const growth = model("FinanceDebtGrowth");
    expect(growth).toContain("@@unique([debtId, transactionId])");
    expect(growth).toContain("fields: [profileId, debtId]");
    expect(growth).toContain("fields: [profileId, transactionId]");
    expect(model("FinanceDebt")).toContain("growths");
    expect(model("FinanceTransaction")).toContain("debtGrowths");
  });

  it("never cascades away a growth and rejects non-positive amounts", () => {
    expect(migration).toContain('CHECK ("amount" > 0)');
    const fk = (name: string) =>
      migration.match(
        new RegExp(`CONSTRAINT "${name}"[^\\n]*\\n[^\\n]*`),
      )?.[0] ?? "";
    expect(fk("FinanceDebtGrowth_profileId_debtId_fkey")).toContain(
      "NO ACTION",
    );
    expect(fk("FinanceDebtGrowth_profileId_transactionId_fkey")).toContain(
      "NO ACTION",
    );
  });

  it("is additive: only creates the new table", () => {
    expect(migration).not.toMatch(/ALTER TABLE|DROP /);
  });
});
