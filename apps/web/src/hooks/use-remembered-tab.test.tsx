import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useRememberedTab } from "./use-remembered-tab";
import { rememberedTabCookieName } from "@/lib/remembered-tab-cookie";

const tabs = ["first", "second", "third"] as const;

function Fixture({
  workspaceId = "ws1",
  explicitValue,
}: {
  workspaceId?: string;
  explicitValue?: string | null;
}) {
  const [tab, setTab] = useRememberedTab({
    scope: "demo",
    workspaceId,
    allowedValues: tabs,
    defaultValue: "first",
    explicitValue,
  });
  return <button onClick={() => setTab("third")}>{tab}</button>;
}

const cookie = (ws: string) => rememberedTabCookieName("demo", ws);
function seed(ws: string, value: string) {
  document.cookie = `${cookie(ws)}=${encodeURIComponent(value)}; Path=/`;
}

describe("useRememberedTab", () => {
  beforeEach(() => {
    for (const ws of ["ws1", "ws2"])
      document.cookie = `${cookie(ws)}=; Path=/; Max-Age=0`;
  });

  it("falls back to the default without a cookie", () => {
    render(<Fixture />);
    expect(screen.getByRole("button")).toHaveTextContent("first");
  });

  it("saves the selected tab to a cookie and restores it on remount", () => {
    const view = render(<Fixture />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveTextContent("third");
    expect(document.cookie).toContain(`${cookie("ws1")}=third`);
    view.unmount();
    render(<Fixture />);
    expect(screen.getByRole("button")).toHaveTextContent("third");
  });

  it("ignores an invalid cookie value", () => {
    seed("ws1", "removed-tab");
    render(<Fixture />);
    expect(screen.getByRole("button")).toHaveTextContent("first");
  });

  it("keeps tabs separate per workspace", () => {
    seed("ws1", "second");
    const view = render(<Fixture workspaceId="ws1" />);
    expect(screen.getByRole("button")).toHaveTextContent("second");
    act(() => view.rerender(<Fixture workspaceId="ws2" />));
    expect(screen.getByRole("button")).toHaveTextContent("first");
  });

  it("lets an explicit URL value beat the cookie and updates the cookie", () => {
    seed("ws1", "second");
    render(<Fixture explicitValue="third" />);
    expect(screen.getByRole("button")).toHaveTextContent("third");
    expect(document.cookie).toContain(`${cookie("ws1")}=third`);
  });

  it("ignores an invalid explicit value and uses the cookie", () => {
    seed("ws1", "second");
    render(<Fixture explicitValue="bogus" />);
    expect(screen.getByRole("button")).toHaveTextContent("second");
  });

  it("does not carry a picked tab into another workspace", () => {
    seed("ws2", "second");
    const view = render(<Fixture workspaceId="ws1" />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveTextContent("third");
    act(() => view.rerender(<Fixture workspaceId="ws2" />));
    expect(screen.getByRole("button")).toHaveTextContent("second");
  });

  it("ignores a malformed cookie instead of throwing", () => {
    document.cookie = `${cookie("ws1")}=%; Path=/`;
    render(<Fixture />);
    expect(screen.getByRole("button")).toHaveTextContent("first");
  });

  it("renders the saved tab on the very first render, before auth resolves the workspace id", () => {
    seed("ws1", "second");
    localStorage.setItem("selected-workspace-id", "ws1");
    const frames: string[] = [];
    function Probe() {
      const [tab] = useRememberedTab({
        scope: "demo",
        workspaceId: undefined,
        allowedValues: tabs,
        defaultValue: "first",
      });
      frames.push(tab);
      return null;
    }
    render(<Probe />);
    localStorage.removeItem("selected-workspace-id");
    expect(frames[0]).toBe("second");
    expect(frames).not.toContain("first");
  });
});
