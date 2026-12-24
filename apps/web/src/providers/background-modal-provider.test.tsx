import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { BackgroundModalMount, BackgroundModalProvider, useBackgroundModal } from "./background-modal-provider";

it("retains a closed form across navigation and reopens it after an error", async () => {
  let reject!: (error: Error) => void;
  const request = vi.fn(() => new Promise<void>((_, fail) => { reject = fail; }));
  function Form() {
    const [value, setValue] = useState("");
    const [error, setError] = useState("");
    const modal = useBackgroundModal();
    return modal.visible ? <div role="dialog">
      <input aria-label="Title" value={value} onChange={(event) => setValue(event.target.value)} />
      <button onClick={modal.close}>Close</button>
      <button disabled={modal.pending} onClick={() => void modal.run(value, request).catch((cause: Error) => setError(cause.message))}>Save</button>
      {error && <span>{error}</span>}
    </div> : null;
  }
  function Page() {
    const [open, setOpen] = useState(true);
    return <BackgroundModalMount id="workspace-a:vp" open={open} onClose={() => setOpen(false)}><Form /></BackgroundModalMount>;
  }
  const tree = (page: boolean) => <BackgroundModalProvider>{page ? <Page /> : <div>Other page</div>}</BackgroundModalProvider>;
  const view = render(tree(true));
  fireEvent.change(await screen.findByLabelText("Title"), { target: { value: "My VP" } });
  fireEvent.click(screen.getByText("Save"));
  fireEvent.click(screen.getByText("Close"));
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(tree(false));
  await act(async () => reject(new Error("Schedule failed")));
  expect(screen.getByLabelText("Title")).toHaveValue("My VP");
  expect(screen.getByText("Schedule failed")).toBeVisible();
  expect(request).toHaveBeenCalledOnce();
});

it("does not run a duplicate submission and announces success after dismissal", async () => {
  let finish!: () => void;
  const request = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  const notify = vi.fn();
  function Form() {
    const modal = useBackgroundModal();
    return modal.visible ? <div role="dialog">
      <button onClick={modal.close}>Close</button>
      <button onClick={() => { void modal.run({ title: "VP name" }, request); void modal.run({}, request); }}>Save</button>
    </div> : null;
  }
  function Page() {
    const [open, setOpen] = useState(true);
    return <BackgroundModalMount id="workspace-a:vp" open={open} onClose={() => setOpen(false)}><Form /></BackgroundModalMount>;
  }
  render(<BackgroundModalProvider onSuccess={notify}><Page /></BackgroundModalProvider>);
  fireEvent.click(await screen.findByText("Save"));
  fireEvent.click(screen.getByText("Close"));
  await act(async () => finish());
  expect(request).toHaveBeenCalledOnce();
  expect(notify).toHaveBeenCalledWith({ title: "VP name" });
  expect(screen.queryByRole("dialog")).toBeNull();
});
