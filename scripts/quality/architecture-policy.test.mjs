import assert from "node:assert/strict";
import test from "node:test";
import {
  inspectArchitectureSource,
  resolveImport,
  staticImports,
} from "./architecture-policy.mjs";

test("extracts and resolves static imports without a TypeScript compiler", () => {
  const source = `
    import type { A } from "../core/a";
    export { B } from '@/lib/b';
    const lazy = import("./lazy");
  `;
  assert.deepEqual(staticImports(source), ["../core/a", "@/lib/b", "./lazy"]);
  assert.equal(
    resolveImport("apps/api/src/domains/example/file.ts", "../core/a"),
    "apps/api/src/domains/core/a",
  );
  assert.equal(
    resolveImport("apps/web/src/example.ts", "@/lib/b"),
    "apps/web/src/lib/b",
  );
});

test("rejects platform imports of product implementation", () => {
  const failures = inspectArchitectureSource(
    "apps/api/src/domains/telegram/telegram-bots/core/new-dispatcher.ts",
    `import { FinanceCoreService } from "@consumer-finance/api/catalog/finance-core.service";`,
  );
  assert.match(failures.join("\n"), /core\/platform cannot import finance/);
});

test("enforces standalone ownership for CommonJS dependencies", () => {
  const source = "const config = require('../../../apps/standalone/finance/web/src/config/server-env');";
  assert.match(
    inspectArchitectureSource("products/finance/web/bootstrap.ts", source).join("\n"),
    /Standalone Finance host internals/,
  );
  assert.deepEqual(staticImports("auth.require('adSales.crm.view')"), []);
});

test("keeps internal Finance separate from consumer Finance", () => {
  const failures = inspectArchitectureSource(
    "products/finance/api/catalog/new-use-case.ts",
    `import { AccountsService } from "@api/domains/finance/accounts/accounts.service";`,
  );
  assert.match(failures.join("\n"), /separate products/);
});

test("consumer Finance business does not depend on its Telegram adapter", () => {
  const failures = inspectArchitectureSource(
    "products/finance/api/ledger/new-use-case.ts",
    `import { FinanceBotService } from "@consumer-finance/bot/finance-bot.service";`,
  );
  assert.match(
    failures.join("\n"),
    /cannot depend on its Telegram runtime adapter/,
  );
});

test("rejects consumer imports of internal Finance helpers and product UI", () => {
  const file =
    "products/finance/web/components/new-screen.tsx";
  const failures = inspectArchitectureSource(
    file,
    `
      import { formatMoney } from "@/lib/features/finance/money";
      import { CampaignsTable } from "@/components/features/growth/campaigns-table";
    `,
  );
  assert.match(failures.join("\n"), /internal Finance web implementation/);
  assert.match(failures.join("\n"), /another product's feature UI/);
});

test("consumer Finance owns visual components, providers, and query keys", () => {
  const failures = inspectArchitectureSource(
    "products/finance/web/components/new-screen.tsx",
    `
      import { Button } from "@/components/ui/primitives";
      import { IconAvatar } from "@/components/icons/icon-avatar";
      import { useAppToast } from "@/providers/toast-provider";
      import { queryKeys } from "@/lib/query-keys";
    `,
  );
  assert.equal(failures.length, 4);
  assert.match(failures.join("\n"), /owns its visual components/);
  assert.match(failures.join("\n"), /query-key and cache boundary/);
});

test("consumer Finance does not rely on global table presentation classes", () => {
  const failures = inspectArchitectureSource(
    "products/finance/web/components/new-table.tsx",
    `export const table = <div className="table-scroll" />;`,
  );
  assert.match(failures.join("\n"), /Finance-owned table styles/);
});

test("consumer Finance cannot bypass or leak its API and state boundary", () => {
  const consumerFailures = inspectArchitectureSource(
    "products/finance/web/components/new-screen.tsx",
    `import { accountsApi } from "@/lib/api";`,
  );
  const internalFailures = inspectArchitectureSource(
    "apps/web/src/components/features/finance/accounts/new-screen.tsx",
    `
      import { consumerFinanceApi } from "@consumer-finance/web/lib/consumer-finance-api";
      import { ConsumerFinanceProvider } from "@consumer-finance/web/provider/consumer-finance-provider";
    `,
  );
  assert.match(consumerFailures.join("\n"), /consumer-owned API boundary/);
  assert.match(
    internalFailures.join("\n"),
    /cannot be imported by another product/,
  );
});

test("rejects low-level Telegram SDK imports outside the shared adapter", () => {
  const failures = inspectArchitectureSource(
    "apps/api/src/domains/telegram/example/new-parser.ts",
    `import { HTMLParser } from "telegram/extensions/html";`,
  );
  assert.match(failures.join("\n"), /Low-level Telegram SDK imports/);
});

test("rejects Prisma orchestration in controllers", () => {
  const failures = inspectArchitectureSource(
    "apps/api/src/domains/example/example.controller.ts",
    `import { PrismaService } from "../../../prisma/prisma.service";`,
  );
  assert.match(failures.join("\n"), /presentation controller/);
});

test("rejects scattered environment access and frontend polling", () => {
  const apiFailures = inspectArchitectureSource(
    "apps/api/src/domains/example/example.service.ts",
    `const token = process.env.EXAMPLE_TOKEN;`,
  );
  const webFailures = inspectArchitectureSource(
    "apps/web/src/components/features/example/example.tsx",
    `const query = useQuery({ refetchInterval: 1000 });`,
  );
  assert.match(apiFailures.join("\n"), /approved configuration boundary/);
  assert.match(webFailures.join("\n"), /frontend polling/);
});

test("rejects duplicate HTTP clients and framework leakage", () => {
  const clientFailures = inspectArchitectureSource(
    "apps/web/src/components/features/example/example.tsx",
    `const client = axios.create({ baseURL: "/api" });`,
  );
  const sharedFailures = inspectArchitectureSource(
    "packages/shared/src/example.ts",
    `import type { Prisma } from "@prisma/client";`,
  );
  const apiFailures = inspectArchitectureSource(
    "apps/api/src/domains/example/example.service.ts",
    `import { cache } from "react";`,
  );
  assert.match(clientFailures.join("\n"), /duplicate HTTP client/);
  assert.match(sharedFailures.join("\n"), /Shared contracts cannot depend/);
  assert.match(apiFailures.join("\n"), /cannot depend on React or Next/);
});

test("rejects feature-specific System Bot post-import transports", () => {
  const failures = inspectArchitectureSource(
    "apps/web/src/lib/features/growth/example-api.ts",
    `client.post("/telegram/system-bot/promo-post-import");`,
  );
  assert.match(failures.join("\n"), /canonical post-import API/);
});

test("rejects feature-owned low-level modal draft persistence", () => {
  const failures = inspectArchitectureSource(
    "apps/web/src/components/features/example/example-modal.tsx",
    `
      import { readWorkspaceModalDrafts } from "@/lib/workspace-modal-drafts";
      export function ExampleModal() { return readWorkspaceModalDrafts; }
    `,
  );
  assert.match(failures.join("\n"), /must use useWorkspaceModalDrafts/);

  const canonicalConsumer = inspectArchitectureSource(
    "apps/web/src/components/features/example/example-modal.tsx",
    `
      import { selectedWorkspaceDraftScope } from "@/lib/workspace-modal-drafts";
      import { useWorkspaceModalDrafts } from "@/hooks/use-workspace-modal-drafts";
      export function ExampleModal() { return selectedWorkspaceDraftScope() && useWorkspaceModalDrafts; }
    `,
  );
  assert.deepEqual(canonicalConsumer, []);
});

test("rejects query and API orchestration in new App Router pages", () => {
  const failures = inspectArchitectureSource(
    "apps/web/src/app/(internal)/(example)/page.tsx",
    `
      import { useQuery } from "@tanstack/react-query";
      import { exampleApi } from "@/lib/features/example/example-api";
      export default function Page() { useQuery({ queryKey: ['x'] }); }
    `,
  );
  assert.match(failures.join("\n"), /feature container/);
  assert.match(failures.join("\n"), /imports domain API\/helper/);
});

test("allows product code to depend on platform adapters and shared contracts", () => {
  const failures = inspectArchitectureSource(
    "apps/api/src/domains/telegram/consumer-finance/catalog/new-use-case.ts",
    `
      import { TelegramBotDeliveryService } from "../../telegram-bots/core/telegram-bot-delivery.service";
      import { telegramBotMessagePayload } from "../../../../telegram/shared/bot/telegram-bot-message";
      import type { ConsumerFinanceSession } from "@telegram-system/shared";
    `,
  );
  assert.deepEqual(failures, []);
});

test("standalone Finance is the composition host for its own product", () => {
  const host = "apps/standalone/finance/web/src";
  assert.equal(resolveImport(`${host}/app/page.tsx`, "@finance-web/components/app"), `${host}/components/app`);
  assert.deepEqual(inspectArchitectureSource(`${host}/components/app.tsx`, `
    import { Login } from "@consumer-finance/web/components/app/login";
    import { client } from "@finance-web/lib/http/transport";
  `), []);
  assert.match(inspectArchitectureSource(`${host}/components/app.tsx`,
    'import { Card } from "@/components/ui/primitives";').join("\n"), /cannot import Telegram System/);
  assert.match(inspectArchitectureSource("products/finance/web/components/app.tsx",
    'import { client } from "@finance-web/lib/http/transport";').join("\n"), /composition host/);
  assert.match(inspectArchitectureSource("apps/standalone/finance/api/src/ledger.service.ts",
    'import { Ledger } from "@api/domains/finance/ledger";').join("\n"), /separate products/);
});

test("applies local configuration and HTTP construction boundaries to standalone Finance", () => {
  const host = "apps/standalone/finance/web/src";
  assert.deepEqual(inspectArchitectureSource(`${host}/config/public-env.ts`, "export const api = process.env.URL;"), []);
  assert.deepEqual(inspectArchitectureSource(`${host}/lib/http/transport.ts`, "export const client = axios.create();"), []);
  const invalid = inspectArchitectureSource(`${host}/app/page.tsx`, `
    import { api } from "@consumer-finance/web/lib/api/ledger";
    const url = process.env.URL;
    const client = axios.create();
  `).join("\n");
  assert.match(invalid, /configuration boundary/);
  assert.match(invalid, /duplicate HTTP client/);
  assert.match(invalid, /imports domain API/);
});

test("forbids startOperation/setProgress for a modal save outside bulk-progress allowlist", () => {
  const source = "const { startOperation } = useAppToast(); startOperation({ id: 'x' });";
  assert.match(
    inspectArchitectureSource("apps/web/src/components/features/foo/foo-modal.tsx", source).join("\n"),
    /startOperation\/setProgress in a modal/,
  );
  assert.match(
    inspectArchitectureSource("products/finance/web/components/bar-dialog.tsx", "setProgress({});").join("\n"),
    /startOperation\/setProgress in a modal/,
  );
  assert.deepEqual(
    inspectArchitectureSource("apps/web/src/components/features/growth/ad-sales/ad-sales-sale-details-dialog.tsx", source),
    [],
  );
  assert.deepEqual(
    inspectArchitectureSource("apps/web/src/components/features/foo/foo-hook.ts", source),
    [],
  );
});
