import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FeatureDefinition } from "@telegram-system/shared";
import { RoleEditor } from "./role-editor";

vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({ onChange, onPendingChange, disabled }: { onChange: (id: string) => void; onPendingChange?: (pending: boolean) => void; disabled?: boolean }) => <>
    <button type="button" disabled={disabled} onClick={() => onChange("icon-content")}>Choose role icon</button>
    <button type="button" onClick={() => onPendingChange?.(true)}>Start icon</button>
    <button type="button" onClick={() => { onChange("icon-new"); onPendingChange?.(false); }}>Finish icon</button>
  </>,
}));
vi.mock("@/components/layout/v2/section-tabs", () => ({ useIsV2: () => true }));

const posts: FeatureDefinition = {
  id: "posts",
  labelKey: "features.posts.label",
  descriptionKey: "features.posts.description",
  surfaces: { navigation: [], search: [], dashboard: [] },
  i18nNamespaces: ["common"],
  permissions: [
    { id: "posts.view", featureId: "posts", capability: "view", labelKey: "", descriptionKey: "", sensitivity: "standard" },
    { id: "posts.create", featureId: "posts", capability: "create", labelKey: "", descriptionKey: "", sensitivity: "standard" },
    { id: "posts.publish", featureId: "posts", capability: "publish", labelKey: "", descriptionKey: "", sensitivity: "sensitive" },
  ],
};

const crm: FeatureDefinition = {
  id: "adSales.crm",
  labelKey: "features.adSales.crm.label",
  descriptionKey: "features.adSales.crm.description",
  surfaces: { navigation: [], search: [], dashboard: [] },
  i18nNamespaces: ["common", "navigation", "ad-sales/common"],
  permissions: [
    { id: "adSales.crm.view", featureId: "adSales.crm", capability: "view", labelKey: "", descriptionKey: "", sensitivity: "standard" },
    { id: "adSales.crm.viewOwn", featureId: "adSales.crm", capability: "viewOwn", labelKey: "", descriptionKey: "", sensitivity: "standard" },
    { id: "adSales.crm.viewAny", featureId: "adSales.crm", capability: "viewAny", labelKey: "", descriptionKey: "", sensitivity: "sensitive" },
    { id: "adSales.crm.create", featureId: "adSales.crm", capability: "create", labelKey: "", descriptionKey: "", sensitivity: "standard" },
    { id: "adSales.crm.editOwn", featureId: "adSales.crm", capability: "editOwn", labelKey: "", descriptionKey: "", sensitivity: "standard" },
    { id: "adSales.crm.editAny", featureId: "adSales.crm", capability: "editAny", labelKey: "", descriptionKey: "", sensitivity: "standard" },
  ],
};

const mtproto: FeatureDefinition = {
  id: "mtproto",
  labelKey: "features.mtproto.label",
  descriptionKey: "features.mtproto.description",
  surfaces: { navigation: [], search: [], dashboard: [] },
  i18nNamespaces: ["common"],
  permissions: [
    { id: "mtproto.manageOwn", featureId: "mtproto", capability: "manageOwn", labelKey: "", descriptionKey: "", sensitivity: "critical" },
    { id: "mtproto.manageAny", featureId: "mtproto", capability: "manageAny", labelKey: "", descriptionKey: "", sensitivity: "critical" },
  ],
};

describe("RoleEditor", () => {
  it("keeps icon and name together and waits for the selected icon before saving", () => {
    const save = vi.fn();
    render(<RoleEditor open role={null} features={[]} saving={false} onClose={vi.fn()} onSave={save} />);
    const name = screen.getAllByRole("textbox")[0];
    fireEvent.change(name, { target: { value: "Editor" } });
    const picker = screen.getByRole("button", { name: "Choose role icon" });
    expect(picker.closest(".nx-icon-name-field")).toContainElement(name);
    fireEvent.click(screen.getByRole("button", { name: "Start icon" }));
    expect(picker).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save role" })).toBeDisabled();
    fireEvent.submit(name.closest("form")!);
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Finish icon" }));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: "Editor", iconId: "icon-new" }));
  });
  it("releases the pending icon state when the editor is reopened", () => {
    const props = { role: null, features: [], saving: false, onClose: vi.fn(), onSave: vi.fn() };
    const view = render(<RoleEditor {...props} open />);
    fireEvent.click(screen.getByRole("button", { name: "Start icon" }));
    view.rerender(<RoleEditor {...props} open={false} />);
    view.rerender(<RoleEditor {...props} open />);
    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Editor" } });
    expect(screen.getByRole("button", { name: "Save role" })).toBeEnabled();
  });
  it("shows No access, not Full access, for a feature with only critical permissions in a new allowlist role", () => {
    render(<RoleEditor open role={null} features={[mtproto]} saving={false} onClose={vi.fn()} onSave={vi.fn()} />);
    expect(screen.getByRole("button", { name: "No access" }).className).toContain("bg-blue-600");
    expect(screen.getByRole("button", { name: "Full access" }).className).not.toContain("bg-blue-600");
    fireEvent.click(screen.getByRole("button", { name: "Full access" }));
    expect(screen.getByRole("button", { name: "Full access" }).className).toContain("bg-blue-600");
    fireEvent.click(screen.getByRole("button", { name: "Own data" }));
    expect(screen.getByRole("button", { name: "Own data" }).className).toContain("bg-blue-600");
  });

  it.each(["ALLOWLIST", "DENYLIST"] as const)("revokes sensitive actions for View and No access in %s", (mode) => {
    for (const level of ["View", "No access"]) {
      const onSave = vi.fn();
      const { unmount } = render(<RoleEditor open role={null} features={[posts]} saving={false} onClose={vi.fn()} onSave={onSave} />);
      fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Viewer" } });
      if (mode === "DENYLIST") fireEvent.click(screen.getByText("Broad role with exceptions"));
      fireEvent.click(screen.getByRole("button", { name: /advanced sensitive actions/i }));
      const publish = screen.getByRole("checkbox", { name: /publish/i });
      if (!(publish as HTMLInputElement).checked) fireEvent.click(publish);
      fireEvent.click(screen.getByRole("button", { name: level }));
      expect(publish).not.toBeChecked();
      fireEvent.click(screen.getByRole("button", { name: "Save role" }));
      const saved = onSave.mock.calls[0][0];
      expect(saved.permissionKeys.includes("posts.publish")).toBe(mode === "DENYLIST");
      unmount();
    }
  });

  it("saves a picked icon and can grant every posts permission", () => {
    const onSave = vi.fn();
    render(<RoleEditor open role={null} features={[posts]} saving={false} onClose={vi.fn()} onSave={onSave} />);

    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "Content manager" } });
    fireEvent.click(screen.getByRole("button", { name: "Choose role icon" }));
    fireEvent.click(screen.getByRole("button", { name: "Full access" }));
    fireEvent.click(screen.getByRole("button", { name: /advanced sensitive actions/i }));
    fireEvent.click(screen.getByRole("checkbox", { name: /publish/i }));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      name: "Content manager",
      iconId: "icon-content",
      permissionKeys: expect.arrayContaining(["posts.view", "posts.create", "posts.publish"]),
    }));
  });

  it("grants the CRM ownership scope from View without granting all contacts", () => {
    const onSave = vi.fn();
    render(<RoleEditor open role={null} features={[crm]} saving={false} onClose={vi.fn()} onSave={onSave} />);

    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "CRM viewer" } });
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      permissionKeys: expect.arrayContaining(["adSales.crm.view", "adSales.crm.viewOwn"]),
    }));
    expect(onSave.mock.calls[0]?.[0].permissionKeys).not.toContain("adSales.crm.viewAny");
  });

  it("grants the CRM all-contacts scope from Full access", () => {
    const onSave = vi.fn();
    render(<RoleEditor open role={null} features={[crm]} saving={false} onClose={vi.fn()} onSave={onSave} />);

    fireEvent.change(screen.getAllByRole("textbox")[0], { target: { value: "CRM manager" } });
    fireEvent.click(screen.getByRole("button", { name: "Full access" }));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      permissionKeys: expect.arrayContaining([
        "adSales.crm.view",
        "adSales.crm.viewOwn",
        "adSales.crm.viewAny",
        "adSales.crm.create",
        "adSales.crm.editOwn",
        "adSales.crm.editAny",
      ]),
    }));
  });
});

describe("RoleEditor saving", () => {
  it("shows the modal loader and a disabled footer while saving, keeping typed data", () => {
    render(<RoleEditor open role={null} features={[posts]} saving onClose={vi.fn()} onSave={vi.fn()} />);
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: /Save role/ })).toBeDisabled();
    expect(screen.queryByText(/Processing|Saving…/)).toBeNull();
  });

  it("has no loader when idle", () => {
    render(<RoleEditor open role={null} features={[posts]} saving={false} onClose={vi.fn()} onSave={vi.fn()} />);
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-busy");
  });

  it("creates a read-only investor role from a preset", () => {
    const onSave = vi.fn();
    render(<RoleEditor open role={null} features={[posts, crm]} saving={false} onClose={vi.fn()} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: "Preset: Investor" }));
    fireEvent.click(screen.getByRole("button", { name: "Save role" }));
    const saved = onSave.mock.calls[0][0];
    expect(saved.name).toBe("Investor");
    expect(saved.mode).toBe("ALLOWLIST");
    expect(saved.permissionKeys.length).toBeGreaterThan(0);
    expect(saved.permissionKeys.every((k: string) => /\.(view|viewOwn|viewAny)$/.test(k))).toBe(true);
  });

  it("hides presets when editing an existing role", () => {
    const role = { id: "r", name: "X", mode: "ALLOWLIST", permissionKeys: [], version: 1 } as never;
    render(<RoleEditor open role={role} features={[posts]} saving={false} onClose={vi.fn()} onSave={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Preset: Investor" })).toBeNull();
  });
});
