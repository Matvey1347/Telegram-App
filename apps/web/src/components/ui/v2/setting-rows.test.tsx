import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Modal as ClassicModal } from "../modal";
import "./dialog-test";
import { SettingRows } from "./setting-rows";

describe("SettingRows", () => {
  it("opens a window per row and keeps link rows as links", () => {
    render(<SettingRows rows={[
      { id: "space", title: "Workspace", content: <input aria-label="Name" /> },
      { id: "roles", title: "Roles", href: "/roles" },
    ]} />);
    expect(screen.queryByLabelText("Name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Workspace" }));
    expect(screen.getByRole("dialog", { name: "Workspace" })).toContainElement(screen.getByLabelText("Name"));
    expect(screen.getByRole("link", { name: "Roles" }).getAttribute("href")).toBe("/roles");
  });

  it("stays open while a window inside it is open", () => {
    render(<SettingRows rows={[{ id: "team", title: "Team",
      content: <ClassicModal open onClose={() => {}} title="Add member">form</ClassicModal> }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Team" }));
    fireEvent.keyDown(screen.getByText("form"), { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Team" })).toBeTruthy();
  });
});
