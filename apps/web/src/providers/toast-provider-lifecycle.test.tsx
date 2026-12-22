import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ToastProvider, useOperationFeedback } from "@/providers/toast-provider";

function CompletedOperation() {
  const operation = useOperationFeedback();
  return <button onClick={() => operation.start({ id: "save", message: "Saving" }).succeed({ message: "Saved" })}>Complete</button>;
}

afterEach(() => vi.useRealTimers());

it("clears the pending dismissal when the provider unmounts", () => {
  vi.useFakeTimers();
  const { unmount } = render(<ToastProvider><CompletedOperation /></ToastProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Complete" }));
  expect(screen.getByText("Saved")).toBeInTheDocument();
  expect(vi.getTimerCount()).toBe(1);

  unmount();
  expect(vi.getTimerCount()).toBe(0);
  act(() => vi.runAllTimers());
});
