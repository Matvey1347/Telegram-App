import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { normalizeTelegramInviteLink } from "@telegram-system/shared/telegram-invite-link";
import { FormField } from "@/components/ui/primitives";
import { CampaignMultiValueSelect } from "./campaign-multi-value-select";

describe("CampaignMultiValueSelect trigger height", () => {
  it("keeps the promo and invite trigger in the same field height as member selects", () => {
    render(
      <CampaignMultiValueSelect
        value={["a"]}
        onChange={vi.fn()}
        options={[{ value: "a", label: "First promo" }]}
        placeholder="Select promos"
      />,
    );

    const trigger = screen.getByRole("button", { name: /First promo/ });
    // Selected chips must not make the field taller than the 36px member and
    // channel fields (min-h-9 with py-1), so py-2/min-h-11 is not allowed.
    expect(trigger).toHaveClass("min-h-9", "py-1");
    expect(trigger).not.toHaveClass("min-h-11", "py-2");
  });
});

describe("CampaignMultiValueSelect", () => {
  it("returns focus to the selector when opening its action", async () => {
    const action = vi.fn();
    render(<CampaignMultiValueSelect value={[]} onChange={vi.fn()} options={[]} placeholder="Types" action={{ label: "Add type", onClick: action }} />);
    const trigger = screen.getByRole("button", { name: "Types" });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole("button", { name: "Add type" }));
    expect(action).toHaveBeenCalled();
    expect(trigger).toHaveFocus();
  });
  it("keeps search and options inside the visible viewport when the keyboard opens", async () => {
    const viewport = new EventTarget();
    Object.defineProperties(viewport, { height: { value: 250 }, offsetTop: { value: 0 } });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    try {
      render(<CampaignMultiValueSelect value={[]} onChange={vi.fn()} options={[{ value: "a", label: "Travel" }]} placeholder="Types" />);
      await userEvent.click(screen.getByRole("button", { name: "Types" }));
      const menu = screen.getByRole("textbox", { name: "Search..." }).closest("[style*='max-height']");
      expect(menu).toHaveStyle({ maxHeight: "218px" });
      expect(screen.getByRole("button", { name: "Travel" })).toBeVisible();
    } finally {
      Object.defineProperty(window, "visualViewport", { configurable: true, value: undefined });
    }
  });
  it("ends above the keyboard when its field is already under it", async () => {
    const viewport = new EventTarget();
    Object.defineProperties(viewport, { height: { value: 384 }, offsetTop: { value: 0 } });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    const rect = vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(12, 413, 376, 46));
    try {
      render(<CampaignMultiValueSelect value={[]} onChange={vi.fn()} options={[{ value: "a", label: "Travel" }]} placeholder="Types" />);
      await userEvent.click(screen.getByRole("button", { name: "Types" }));
      expect(screen.getByRole("textbox", { name: "Search..." }).closest("[style*='max-height']")).toHaveStyle({ top: "16px", maxHeight: "352px" });
    } finally {
      rect.mockRestore();
      Object.defineProperty(window, "visualViewport", { configurable: true, value: undefined });
    }
  });
  it("is read as its field with the chosen values, and its search keeps its own name", async () => {
    render(<FormField label="Promos" required error="Choose a promo">
      <CampaignMultiValueSelect value={["a"]} onChange={vi.fn()} options={[{ value: "a", label: "First promo" }]} placeholder="Select promos" />
    </FormField>);
    await userEvent.click(screen.getByRole("button", { name: "Promos: First promo" }));
    const search = screen.getByRole("textbox", { name: "Search..." });
    expect(search).toBeValid();
    expect(search).not.toBeRequired();
  });

  it("opens its options without updating a parent during render", async () => {
    function Parent() {
      const [requested, setRequested] = useState(false);
      return (
        <>
          <CampaignMultiValueSelect
            value={[]}
            onChange={vi.fn()}
            options={[]}
            placeholder="Select invite links"
            onOpen={() => setRequested(true)}
          />
          {requested ? <span>Options requested</span> : null}
        </>
      );
    }

    render(<Parent />);
    await userEvent.click(
      screen.getByRole("button", { name: "Select invite links" }),
    );

    expect(screen.getByText("Options requested")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search...")).toBeInTheDocument();
  });

  it("offers verification for a typed invite link and closes after success", async () => {
    const onCreateOption = vi.fn().mockResolvedValue(undefined);
    render(
      <CampaignMultiValueSelect
        value={[]}
        onChange={vi.fn()}
        options={[]}
        placeholder="Select invite links"
        canCreateOption={(input) => input.startsWith("https://t.me/+")}
        onCreateOption={onCreateOption}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Select invite links" }),
    );
    await userEvent.type(
      screen.getByPlaceholderText("Search..."),
      "https://t.me/+Verified_1",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Verify and add this invite link" }),
    );
    expect(onCreateOption).toHaveBeenCalledWith("https://t.me/+Verified_1");
    expect(screen.queryByPlaceholderText("Search...")).not.toBeInTheDocument();
  });

  it("keeps the stored option selectable when an equivalent URL is pasted", async () => {
    render(
      <CampaignMultiValueSelect
        value={[]}
        onChange={vi.fn()}
        options={[{ value: "stored", label: "Stored", searchText: "https://t.me/+ReviewExample" }]}
        placeholder="Select invite links"
        normalizeSearch={(input) => normalizeTelegramInviteLink(input) ?? input}
        canCreateOption={() => false}
        onCreateOption={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Select invite links" }));
    await userEvent.type(screen.getByPlaceholderText("Search..."), "t.me/+ReviewExample?utm=1");
    expect(screen.getByRole("button", { name: /Stored/ })).toBeInTheDocument();
  });
});
