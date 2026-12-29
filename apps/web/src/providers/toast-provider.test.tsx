import { act, fireEvent, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { API_MUTATION_EVENT } from "@/lib/api";
import {
  useAppToast,
  useOperationFeedback,
} from "@/providers/toast-provider";
import { renderWithProviders } from "@/test/render-with-providers";

const cancelOperation = vi.fn();

function OperationHarness() {
  const operation = useOperationFeedback();
  const { pushToast, setProgress } = useAppToast();
  const primaryHandle = useRef<ReturnType<typeof operation.start> | null>(null);

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          primaryHandle.current = operation.start({
            id: "sync:1",
            title: "Sync channel",
            message: "Starting sync…",
          });
        }}
      >
        Start
      </button>
      <button
        type="button"
        onClick={() =>
          primaryHandle.current?.update({
            message: "Resolving Telegram entity",
            current: 2,
            total: 4,
          })
        }
      >
        Update
      </button>
      <button
        type="button"
        onClick={() =>
          primaryHandle.current?.succeed({
            message: "Channel sync completed",
            details: "4 synced · 0 failed",
          })
        }
      >
        Succeed
      </button>
      <button
        type="button"
        onClick={() =>
          primaryHandle.current?.fail({
            message: "Permission denied",
            code: "FORBIDDEN",
            correlationId: "corr-1",
          })
        }
      >
        Fail
      </button>
      <button
        type="button"
        onClick={() => {
          operation.start({
            id: "duplicate",
            title: "Duplicate op",
            message: "Saving once",
          });
          operation.start({
            id: "duplicate",
            title: "Duplicate op",
            message: "Saving once",
          });
        }}
      >
        Duplicate start
      </button>
      <button
        type="button"
        onClick={() => {
          const firstHandle = operation.start({
            id: "parallel:1",
            title: "First operation",
            message: "First loading",
          });
          const secondHandle = operation.start({
            id: "parallel:2",
            title: "Second operation",
            message: "Second loading",
          });
          firstHandle.succeed({ message: "First done" });
          secondHandle.fail({ message: "Second failed", code: "FAILED" });
        }}
      >
        Parallel
      </button>
      <button
        type="button"
        onClick={() =>
          setProgress({
            id: "progress-1",
            title: "Sync channel",
            current: 2,
            total: 4,
            message: "Resolving Telegram entity",
          })
        }
      >
        Legacy progress
      </button>
      <button
        type="button"
        onClick={() =>
          setProgress({
            id: "progress-1",
            title: "Sync channel",
            current: 9,
            total: 9,
            message: "Channel sync completed",
            completed: true,
            successCount: 8,
            failedCount: 1,
            skippedCount: 0,
          })
        }
      >
        Legacy mixed complete
      </button>
      <button
        type="button"
        onClick={() => {
          pushToast(
            "Unable to connect to the server. Please try again later.",
            "error",
          );
          pushToast(
            "Unable to connect to the server. Please try again later.",
            "error",
          );
        }}
      >
        Duplicate toast
      </button>
      <button
        type="button"
        onClick={() => {
          window.dispatchEvent(
            new CustomEvent(API_MUTATION_EVENT, {
              detail: { id: "network-update", phase: "start" },
            }),
          );
          window.dispatchEvent(
            new CustomEvent(API_MUTATION_EVENT, {
              detail: {
                id: "network-update",
                phase: "success",
                message: "Saved successfully.",
              },
            }),
          );
          pushToast("Network updated.", "success");
        }}
      >
        API and local success
      </button>
      <button
        type="button"
        onClick={() =>
          operation.start({
            id: "cancelable-import",
            title: "Import posts",
            message: "Post 3",
            current: 3,
            total: 10,
            onCancel: cancelOperation,
          }).update({
            message: "Post 3",
            current: 3,
            total: 10,
            progressSummary: { successful: 2, failed: 1 },
          })
        }
      >
        Cancelable import
      </button>
    </div>
  );
}

describe("ToastProvider", () => {
  afterEach(() => {
    vi.useRealTimers();
    cancelOperation.mockReset();
  });

  it("start creates one loading toast", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    expect(await screen.findByText("Starting sync…")).toBeInTheDocument();
    expect(screen.getByText("Sync channel")).toBeInTheDocument();
  });

  it("shows the live success and failure tally compactly and cancels a loading operation", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Cancelable import" }));

    expect(await screen.findByText("2 successful")).toBeInTheDocument();
    expect(screen.getByText("1 failed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop operation" }));

    expect(cancelOperation).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Post 3")).not.toBeInTheDocument();
  });

  it("update changes the same toast", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    expect(await screen.findByText("Resolving Telegram entity")).toBeInTheDocument();
    expect(screen.getByText("2/4")).toBeInTheDocument();
    expect(screen.queryByText("Starting sync…")).not.toBeInTheDocument();
  });

  it("succeed transforms the same toast without creating a second one", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Succeed" }));

    expect(await screen.findByText("Channel sync completed")).toBeInTheDocument();
    expect(screen.getAllByText("Channel sync completed")).toHaveLength(1);
    expect(screen.queryByText("Starting sync…")).not.toBeInTheDocument();
  });

  it("fail transforms the same toast", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Fail" }));

    expect(await screen.findByText("Permission denied")).toBeInTheDocument();
    expect(
      screen.getByText(/Code: FORBIDDEN[\s\S]*Correlation ID: corr-1/),
    ).toBeInTheDocument();
  });

  it("shows an owner-facing refusal in plain words, without code or correlation id", async () => {
    renderWithProviders(<div />);

    const send = (phase: "start" | "error", extra = {}) =>
      window.dispatchEvent(
        new CustomEvent(API_MUTATION_EVENT, {
          detail: { id: "vp-save", title: "Save", phase, ...extra },
        }),
      );
    act(() => {
      send("start");
      send("error", {
        message: "A publication that has not been sent yet cannot be moved",
        code: "CROSS_PROMOTION_UNSENT_SLOT_CHANGE",
        correlationId: "corr-9",
      });
    });

    // The test has no translation catalog: the key proves the text is translated.
    expect(
      await screen.findByText("telegramPosts.errors.crossPromotionUnsentSlotChange"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Correlation ID/)).not.toBeInTheDocument();
    expect(screen.queryByText(/CROSS_PROMOTION_UNSENT_SLOT_CHANGE/)).not.toBeInTheDocument();
  });

  it("two parallel operations do not mix", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Parallel" }));

    expect(await screen.findByText("First done")).toBeInTheDocument();
    expect(screen.getByText("Second failed")).toBeInTheDocument();
    expect(screen.getByText("Code: FAILED")).toBeInTheDocument();
  });

  it("repeated start with the same ID does not create a duplicate", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Duplicate start" }));

    expect(await screen.findByText("Saving once")).toBeInTheDocument();
    expect(screen.getAllByText("Saving once")).toHaveLength(1);
  });

  it("auto-dismisses success", async () => {
    vi.useFakeTimers();
    renderWithProviders(<OperationHarness />);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      fireEvent.click(screen.getByRole("button", { name: "Succeed" }));
    });
    expect(screen.getByText("Channel sync completed")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3200);
    });

    expect(screen.queryByText("Channel sync completed")).not.toBeInTheDocument();
  });

  it("keeps error visible longer", () => {
    vi.useFakeTimers();
    renderWithProviders(<OperationHarness />);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      fireEvent.click(screen.getByRole("button", { name: "Fail" }));
    });
    expect(screen.getByText("Permission denied")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3200);
    });

    expect(screen.getByText("Permission denied")).toBeInTheDocument();
  });

  it("manual close clears the dismiss timer", () => {
    vi.useFakeTimers();
    renderWithProviders(<OperationHarness />);

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Start" }));
      fireEvent.click(screen.getByRole("button", { name: "Succeed" }));
    });
    expect(screen.getByText("Channel sync completed")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close notification" }));

    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(screen.queryByText("Channel sync completed")).not.toBeInTheDocument();
  });

  it("an automatic API request start shows no Processing alert, only the result", () => {
    renderWithProviders(<OperationHarness />);

    act(() => {
      window.dispatchEvent(
        new CustomEvent(API_MUTATION_EVENT, {
          detail: { id: "auto-1", phase: "start", message: "Waiting for the server…" },
        }),
      );
    });
    expect(screen.queryByText("Waiting for the server…")).not.toBeInTheDocument();
    expect(screen.queryByText("Processing")).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(
        new CustomEvent(API_MUTATION_EVENT, {
          detail: { id: "auto-1", phase: "success", message: "Created successfully." },
        }),
      );
    });
    expect(screen.getByText("Created successfully.")).toBeInTheDocument();
    expect(screen.queryByText("Processing")).not.toBeInTheDocument();
  });

  it("renders compact alerts above the mobile navigation and keeps the desktop position", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    const alert = (await screen.findByText("Resolving Telegram entity")).closest("[role=status]") as HTMLElement;

    expect(alert.querySelector("[style*='width']")).toBeNull();
    expect(alert).toHaveClass("rounded-lg", "py-2");
    const host = document.getElementById("app-notification-stack") as HTMLElement;
    expect(host.className).toContain("left-[max(0.75rem,env(safe-area-inset-left))]");
    expect(host.className).toContain("bottom-[calc(5rem+env(safe-area-inset-bottom))]");
    expect(host.className).toContain("max-w-sm");
    expect(host.className).toContain("lg:bottom-4");
    expect(host.className).toContain("lg:right-4");
  });

  it("managed mutation events do not create automatic toasts", () => {
    renderWithProviders(<OperationHarness />);

    window.dispatchEvent(
      new CustomEvent(API_MUTATION_EVENT, {
        detail: {
          id: "managed-1",
          phase: "start",
          mode: "managed",
          message: "Managed loading",
        },
      }),
    );

    expect(screen.queryByText("Managed loading")).not.toBeInTheDocument();
  });

  it("still supports legacy progress bridges through the global provider", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Legacy progress" }));

    expect(await screen.findByText("Resolving Telegram entity")).toBeInTheDocument();
    expect(screen.getByText("2/4")).toBeInTheDocument();
  });

  it("keeps the error alert and final failure count for completed failed progress", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Legacy progress" }));
    fireEvent.click(screen.getByRole("button", { name: "Legacy mixed complete" }));

    expect(await screen.findByText("Channel sync completed")).toBeInTheDocument();
    expect(screen.getByText("8 successful · 1 failed · 0 skipped")).toBeInTheDocument();
    expect(screen.getByText("1 failed")).toBeInTheDocument();
    expect(screen.queryByText("2/4")).not.toBeInTheDocument();
  });

  it("deduplicates identical toasts fired within a short window", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Duplicate toast" }));

    expect(
      await screen.findByText(
        "Unable to connect to the server. Please try again later.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "Unable to connect to the server. Please try again later.",
      ),
    ).toHaveLength(1);
  });

  it("uses a local success message to update the completed API toast", async () => {
    renderWithProviders(<OperationHarness />);

    fireEvent.click(
      screen.getByRole("button", { name: "API and local success" }),
    );

    expect(await screen.findByText("Network updated.")).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.queryByText("Saved successfully.")).not.toBeInTheDocument();
  });
});
