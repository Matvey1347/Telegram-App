import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import type { StepProblem } from "@/components/ui/v2/step-window";
import { useCrossPromotionReplacement } from "./use-cross-promotion-replacement";

function Window({ replace, onDone }: { replace: (id: string) => Promise<StepProblem | false | undefined>; onDone?: () => void }) {
  const replacement = useCrossPromotionReplacement({ isDraft: false, saving: false });
  return <><button onClick={() => replacement.ask("pub-2")}>Replace</button><output>{replacement.notice}</output>{replacement.dialog(replace, onDone)}</>;
}
const confirm = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Replace" }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Delete and publish now" })));
};

it.each([
  ["a full replacement closes the window", undefined, 1, ""],
  ["a refusal keeps it open with the reason", { message: "Telegram refused" }, 0, "Telegram refused"],
  ["nothing sent keeps it open silently", false, 0, ""],
] as const)("%s", async (_name, result, closed, notice) => {
  const replace = vi.fn().mockResolvedValue(result);
  const onDone = vi.fn();
  render(<Window replace={replace} onDone={onDone} />);
  await confirm();
  expect(replace).toHaveBeenCalledExactlyOnceWith("pub-2");
  expect(onDone).toHaveBeenCalledTimes(closed);
  expect(screen.getByRole("status")).toHaveTextContent(notice);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("sends nothing when the person cancels", () => {
  const replace = vi.fn();
  render(<Window replace={replace} />);
  fireEvent.click(screen.getByRole("button", { name: "Replace" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(replace).not.toHaveBeenCalled();
});
