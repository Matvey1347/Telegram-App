import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useCrmChatSelection } from "./use-crm-chat-selection";

it("clears the mode when the filter or workspace changes and does not restore it on return", () => {
  const { result, rerender } = renderHook(({ key }) => useCrmChatSelection(key), { initialProps: { key: "w1|all" } });
  act(() => result.current.longPress("a"));
  expect([result.current.active, [...result.current.ids]]).toEqual([true, ["a"]]);
  rerender({ key: "w1|unread" });
  expect(result.current.active).toBe(false);
  rerender({ key: "w1|all" });
  expect(result.current.active).toBe(false);
  expect(result.current.ids.size).toBe(0);
  act(() => result.current.longPress("a"));
  rerender({ key: "w2|all" });
  expect(result.current.active).toBe(false);
  rerender({ key: "w1|all" });
  expect(result.current.active).toBe(false);
});

it("ignores a removal that arrives after the list has changed", () => {
  const { result, rerender } = renderHook(({ key }) => useCrmChatSelection(key), { initialProps: { key: "w1|false" } });
  act(() => result.current.longPress("a"));
  const lateRemove = result.current.remove;
  rerender({ key: "w1|true" });
  act(() => result.current.longPress("z"));
  act(() => lateRemove(["a"]));
  expect([result.current.active, [...result.current.ids]]).toEqual([true, ["z"]]);
});
