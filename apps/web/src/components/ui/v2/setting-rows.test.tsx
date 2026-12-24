import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vitest";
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

  it("leaves Escape to a window opened inside it", () => {
    const close = vi.fn();
    render(<SettingRows rows={[{ id: "team", title: "Team",
      content: <ClassicModal open onClose={close} title="Add member"><input aria-label="Member" /></ClassicModal> }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Team" }));
    fireEvent.keyDown(screen.getByLabelText("Member"), { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog", { name: "Team" })).toBeTruthy();
  });

  it("stays open when Escape closes a dropdown beside its sheet", () => {
    const Dropdown = () => createPortal(<input aria-label="Search" />, document.querySelector("dialog")!);
    function Content() {
      const [open, setOpen] = useState(false);
      return <><button onClick={() => setOpen(true)}>Pick</button>{open && <Dropdown />}</>;
    }
    render(<SettingRows rows={[{ id: "a", title: "Space", content: <Content /> }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Space" }));
    fireEvent.click(screen.getByRole("button", { name: "Pick" }));
    fireEvent.keyDown(screen.getByLabelText("Search"), { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Space" })).toBeTruthy();
  });
});
