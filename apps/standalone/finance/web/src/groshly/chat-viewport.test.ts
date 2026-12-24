import { describe, expect, it } from "vitest";
import { nextChatViewport, type ChatViewportInput, type ChatViewportState } from "@telegram-system/shared/chat-viewport";

const base: ChatViewportInput = { shellBottom: 844, height: 844, top: 0, scale: 1, innerHeight: 844, innerWidth: 390, focused: false };
const idle: ChatViewportState = { baseline: 844, width: 390 };
const step = (s: ChatViewportState, i: Partial<ChatViewportInput>) => nextChatViewport(s, { ...base, ...i });

describe("chat viewport transitions", () => {
  it("opens and closes the keyboard, dropping safe-area only while it is open", () => {
    const open = step(idle, { focused: true, height: 500 });
    expect(open).toMatchObject({ bottom: 344, keyboard: true, safeArea: false });
    const closed = step(open.state, { focused: true });
    expect(closed).toMatchObject({ bottom: 0, keyboard: false, safeArea: true });
  });

  it("follows iOS scrolling the visual viewport (offsetTop)", () => {
    expect(step(idle, { focused: true, height: 500, top: 20 })).toMatchObject({ bottom: 324, keyboard: true });
  });

  it("lets the baseline shrink when the browser toolbar grows without a keyboard", () => {
    const shrunk = step(idle, { height: 760 });
    expect(shrunk.keyboard).toBe(false);
    expect(shrunk.state.baseline).toBe(760);
    // later the keyboard opens by 300px from the new baseline
    expect(step(shrunk.state, { focused: true, height: 460, innerHeight: 760 }).keyboard).toBe(true);
  });

  it("does not treat pinch zoom as a keyboard, even with a focused field", () => {
    const zoom = step(idle, { focused: true, scale: 2, height: 300 });
    expect(zoom).toMatchObject({ keyboard: false, bottom: 0 });
    expect(zoom.state.baseline).toBe(844);
  });

  it("keeps the safe area off for a small accessory-row shrink", () => {
    expect(step(idle, { focused: true, height: 800 })).toMatchObject({ bottom: 44, keyboard: false, safeArea: false });
  });

  const land = { innerHeight: 390, innerWidth: 844, shellBottom: 390 };

  it("recovers from rotation with the viewport event before the width update", () => {
    const open = step(idle, { focused: true, height: 500 });
    const first = step(open.state, { ...land, innerWidth: 390, focused: true, height: 200 });
    expect(first.keyboard).toBe(true);
    const second = step(first.state, { ...land, focused: true, height: 200 });
    expect(second).toMatchObject({ keyboard: true, bottom: 190 });
    expect(step(second.state, { ...land, height: 390 })).toMatchObject({ keyboard: false, bottom: 0, safeArea: true });
  });

  it("recovers from rotation with the width update before the viewport event", () => {
    const open = step(idle, { focused: true, height: 500 });
    const first = step(open.state, { ...land, focused: true, height: 500 });
    expect(first.keyboard).toBe(false);
    const second = step(first.state, { ...land, focused: true, height: 200 });
    expect(second.keyboard).toBe(true);
    expect(step(second.state, { ...land, height: 390 })).toMatchObject({ keyboard: false, bottom: 0 });
  });

  it("does not stay stuck after rotating without a focused field", () => {
    const first = step(idle, { ...land, height: 844 });
    const second = step(first.state, { ...land, height: 390 });
    expect(second).toMatchObject({ keyboard: false, bottom: 0 });
    expect(second.state.baseline).toBe(390);
  });

  it("does not report a keyboard on focus when only innerHeight is larger than the viewport", () => {
    const shrunk = step(idle, { height: 760, innerHeight: 844 });
    expect(step(shrunk.state, { focused: true, height: 760, innerHeight: 844 }).keyboard).toBe(false);
  });
});
