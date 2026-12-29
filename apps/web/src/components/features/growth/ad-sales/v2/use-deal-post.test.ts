import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { storedPost, useDealPost } from "./use-deal-post";

const bot = vi.hoisted(() => ({ waitingFor: "", come: (_draft: object) => undefined as void }));
vi.mock("@/components/features/telegram/post-choice/use-post-choice-bot", () => ({ usePostChoiceBot: ({ wholeRow, onImported }: { wholeRow: string; onImported: (owner: string, draft: object) => void }) => {
  bot.come = draft => onImported(wholeRow, draft);
  return { waitingFor: bot.waitingFor };
} }));
beforeEach(() => { bot.waitingFor = ""; });

it("goes on waiting for the one post of a whole deal that was left for later", () => {
  bot.waitingFor = "deal-a";
  const { result } = renderHook(() => useDealPost({ owner: "deal-a", bot: {}, context: "Ad sale", stored: () => storedPost(null, "LATER") }));
  expect(result.current.value.source).toBe("bot");
  // Nothing is answered anew until the post is here.
  expect(result.current.answer()).toEqual({});
  act(() => bot.come({ title: "x", text: "Asked for", imageUrls: [], buttonRows: [] }));
  expect(result.current.answer()).toEqual({ draft: expect.objectContaining({ text: "Asked for" }) });
});
