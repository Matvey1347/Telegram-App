import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Modal } from "@/components/ui/modal";
import { useModalAction } from "@/hooks/use-modal-action";
import { renderWithProviders } from "@/test/render-with-providers";

function Harness({ action }: { action: () => Promise<string> }) {
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState("");
  const modalAction = useModalAction();
  return open ? (
    <Modal
      open
      loading={modalAction.pending}
      onClose={() => setOpen(false)}
      title="Create thing"
      footer={
        <button
          type="button"
          onClick={() =>
            void modalAction.run(action, {
              successMessage: "Thing created.",
            }).then((result) => {
              if (result.status === "success") setOpen(false);
            })
          }
        >
          Create
        </button>
      }
    >
      <input aria-label="Name" value={draft} onChange={(event) => setDraft(event.target.value)} />
    </Modal>
  ) : (
    <p>closed</p>
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useModalAction", () => {
  it("shows the loader (never a Processing alert) while pending, then a success alert and closes", async () => {
    const gate = deferred<string>();
    renderWithProviders(<Harness action={() => gate.promise} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Alpha" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(await screen.findByRole("status", { name: /processing/i })).toBeInTheDocument();
    expect(screen.queryByText("Processing")).not.toBeInTheDocument();
    expect(screen.queryByText("Thing created.")).not.toBeInTheDocument();

    await act(async () => gate.resolve("ok"));
    expect(await screen.findByText("Thing created.")).toBeInTheDocument();
    expect(screen.getByText("closed")).toBeInTheDocument();
  });

  it("on failure shows one error alert, removes the loader, keeps the modal open and the typed data", async () => {
    const gate = deferred<string>();
    renderWithProviders(<Harness action={() => gate.promise} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Alpha" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findByRole("status", { name: /processing/i });

    await act(async () => gate.reject(new Error("Name already taken")));

    expect(await screen.findByRole("alert")).toHaveTextContent("Name already taken");
    await waitFor(() => expect(screen.queryByRole("status", { name: /processing/i })).not.toBeInTheDocument());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Alpha");
    expect(screen.getByRole("button", { name: "Create" })).toBeEnabled();
  });

  it("ignores a second run while one is in flight", async () => {
    const gate = deferred<string>();
    const action = vi.fn(() => gate.promise);
    let results: string[] = [];
    function Probe() {
      const modalAction = useModalAction();
      return (
        <button
          type="button"
          onClick={() => {
            void modalAction.run(action).then((result) => results.push(result.status));
            void modalAction.run(action).then((result) => results.push(result.status));
          }}
        >
          Twice
        </button>
      );
    }
    renderWithProviders(<Probe />);
    fireEvent.click(screen.getByRole("button", { name: "Twice" }));
    await act(async () => gate.resolve("ok"));
    expect(action).toHaveBeenCalledTimes(1);
    expect(results.sort()).toEqual(["busy", "success"]);
    results = [];
  });

  it("shows no alert for a window that says the reason itself", async () => {
    const failed = vi.fn();
    function Quiet() {
      const { run } = useModalAction();
      return <button type="button" onClick={() => void run(() => Promise.reject(new Error("Failed to fetch")), { errorMessage: "", rethrow: true }).catch(failed)}>Send</button>;
    }
    renderWithProviders(<Quiet />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(failed).toHaveBeenCalledOnce());
    expect(screen.queryByText("Failed to fetch")).toBeNull();
  });

  it("rethrows after the alert when asked, for callers with inline error state", async () => {
    let caught: unknown;
    function Probe() {
      const modalAction = useModalAction();
      return (
        <button
          type="button"
          onClick={() =>
            modalAction
              .run(() => Promise.reject(new Error("boom")), { rethrow: true })
              .catch((error) => {
                caught = error;
              })
          }
        >
          Go
        </button>
      );
    }
    renderWithProviders(<Probe />);
    fireEvent.click(screen.getByRole("button", { name: "Go" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
    expect((caught as Error).message).toBe("boom");
  });
});
