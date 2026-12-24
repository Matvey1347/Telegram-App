import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { leadDiscoveryApi } from "@/lib/features/growth/lead-discovery-api";
import { LeadSourceForm } from "./lead-source-form";
import { LeadSourceSettings } from "./lead-source-settings";
import { LeadManualCandidate } from "./lead-manual-candidate";
import { LeadMaterialImport } from "./lead-material-import";
import { LeadSourceImport } from "./lead-source-import";
import { sourceFixture } from "./lead-fixtures.test-support";

const pushToast = vi.fn();
const setProgress = vi.fn();
vi.mock("@/providers/toast-provider", () => ({
  useAppToast: () => ({ setProgress, pushToast, clearProgress: vi.fn() }),
}));

function mount(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const loader = () => document.querySelector('[data-modal-loader="true"]');
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: label }), {
    target: { value },
  });

type Case = {
  name: string;
  spy: () => { mockReturnValue: (v: never) => unknown; mockRejectedValue: (v: unknown) => unknown };
  ok: unknown;
  render: (onClose: () => void) => ReactNode;
  fill: () => void;
  submit: string;
  kept: [label: string, value: string];
};
const cases: Case[] = [
  {
    name: "add source",
    spy: () => vi.spyOn(leadDiscoveryApi, "addSource"),
    ok: sourceFixture(),
    render: (onClose) => <LeadSourceForm workspace="w" onClose={onClose} />,
    fill: () => {
      type("Username, Telegram link or supported identifier", "@chan");
      type("Approved processing reference", "policy:ok");
    },
    submit: "Add source for review",
    kept: ["Approved processing reference", "policy:ok"],
  },
  {
    name: "source settings",
    spy: () => vi.spyOn(leadDiscoveryApi, "updateSource"),
    ok: sourceFixture(),
    render: (onClose) => (
      <LeadSourceSettings source={sourceFixture()} onClose={onClose} />
    ),
    fill: () => type("Source processing reference", "policy:ok"),
    submit: "Save source settings",
    kept: ["Source processing reference", "policy:ok"],
  },
  {
    name: "manual candidate",
    spy: () => vi.spyOn(leadDiscoveryApi, "createCandidate"),
    ok: {},
    render: (onClose) => (
      <LeadManualCandidate workspace="w" observation="o1" onClose={onClose} />
    ),
    fill: () => type("Candidate title", "Acme"),
    submit: "Create review candidate",
    kept: ["Candidate title", "Acme"],
  },
  {
    name: "material import",
    spy: () => vi.spyOn(leadDiscoveryApi, "materials"),
    ok: { changed: 1, unchanged: 0, filtered: 0, gap: false },
    render: (onClose) => (
      <LeadMaterialImport workspace="w" source="s1" onClose={onClose} />
    ),
    fill: () => {
      type("Material 1 message ID", "m1");
      type("Material 1 text", "text");
      fireEvent.change(screen.getByLabelText("Material 1 date"), {
        target: { value: "2026-01-02" },
      });
    },
    submit: "Import materials",
    kept: ["Material 1 text", "text"],
  },
];

beforeEach(() => {
  vi.restoreAllMocks();
  pushToast.mockClear();
  setProgress.mockClear();
});

describe.each(cases)("$name modal save UX", (c) => {
  it("shows the body loader with a disabled footer, then closes on success without a loading toast", async () => {
    const d = deferred<unknown>();
    c.spy().mockReturnValue(d.promise as never);
    const onClose = vi.fn();
    mount(c.render(onClose));
    c.fill();
    fireEvent.click(screen.getByRole("button", { name: c.submit }));
    await waitFor(() => expect(loader()).not.toBeNull());
    expect(
      (screen.getByRole("button", { name: c.submit }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    d.resolve(c.ok);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(setProgress).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledWith(expect.any(String), "success");
  });

  it("keeps the modal open with the entered data and no loader on error", async () => {
    c.spy().mockRejectedValue(new Error("boom"));
    const onClose = vi.fn();
    mount(c.render(onClose));
    c.fill();
    fireEvent.click(screen.getByRole("button", { name: c.submit }));
    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(expect.any(String), "error"),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(loader()).toBeNull();
    expect(
      (screen.getByRole("textbox", { name: c.kept[0] }) as HTMLInputElement)
        .value,
    ).toBe(c.kept[1]);
    expect(setProgress).not.toHaveBeenCalled();
  });
});

describe("source import modal save UX", () => {
  const preview = {
    rows: [
      { reference: "@new", normalizedKey: "tg:new", error: null, existingId: null },
    ],
    validCount: 1,
  };
  async function ready(onClose: () => void) {
    vi.spyOn(leadDiscoveryApi, "preview").mockResolvedValue(preview);
    mount(<LeadSourceImport workspace="w" onClose={onClose} />);
    type("Source list", "@new");
    type("Import processing reference", "policy:ok");
    fireEvent.click(screen.getByRole("button", { name: "Preview sources" }));
    await screen.findByText("Valid rows: 1");
  }

  it("shows the loader while committing and closes on success", async () => {
    const d = deferred<unknown>();
    vi.spyOn(leadDiscoveryApi, "importSources").mockReturnValue(
      d.promise as never,
    );
    const onClose = vi.fn();
    await ready(onClose);
    fireEvent.click(
      screen.getByRole("button", { name: "Import valid new sources" }),
    );
    await waitFor(() => expect(loader()).not.toBeNull());
    d.resolve({ created: 1, existing: 0, errors: [] });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(setProgress).not.toHaveBeenCalled();
  });

  it("keeps the window open and lists failed sources after a partial import", async () => {
    vi.spyOn(leadDiscoveryApi, "importSources").mockResolvedValue({
      created: 0,
      existing: 0,
      errors: [{ reference: "@new", error: "NOT_FOUND" }],
    });
    const onClose = vi.fn();
    await ready(onClose);
    fireEvent.click(
      screen.getByRole("button", { name: "Import valid new sources" }),
    );
    await screen.findByText(/@new: NOT_FOUND/);
    expect(pushToast).not.toHaveBeenCalledWith(expect.any(String), "success");
    expect(onClose).not.toHaveBeenCalled();
    expect(loader()).toBeNull();
  });

  it("disables the footer while previewing", async () => {
    const d = deferred<typeof preview>();
    vi.spyOn(leadDiscoveryApi, "preview").mockReturnValue(d.promise);
    mount(<LeadSourceImport workspace="w" onClose={vi.fn()} />);
    type("Source list", "@new");
    fireEvent.click(screen.getByRole("button", { name: "Preview sources" }));
    await waitFor(() => expect(loader()).not.toBeNull());
    expect(
      screen.getByRole("button", { name: "Preview sources" }).matches(":disabled"),
    ).toBe(true);
    d.resolve(preview);
    await screen.findByText("Valid rows: 1");
  });

  it("keeps the preview and entered data open on a failed import", async () => {
    vi.spyOn(leadDiscoveryApi, "importSources").mockRejectedValue(
      new Error("boom"),
    );
    const onClose = vi.fn();
    await ready(onClose);
    fireEvent.click(
      screen.getByRole("button", { name: "Import valid new sources" }),
    );
    await waitFor(() =>
      expect(pushToast).toHaveBeenCalledWith(expect.any(String), "error"),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(loader()).toBeNull();
    expect(screen.getByText("Valid rows: 1")).toBeTruthy();
    expect(
      (screen.getByRole("textbox", { name: "Import processing reference" }) as HTMLInputElement).value,
    ).toBe("policy:ok");
  });
});
