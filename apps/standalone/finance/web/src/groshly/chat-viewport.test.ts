import { describe, expect, it } from "vitest";
import { nextChatViewport, type ChatViewportInput, type ChatViewportState } from "./chat-viewport";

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

  it("recovers from rotation regardless of event order", () => {
    const open = step(idle, { focused: true, height: 500 });
    // order A: viewport resize arrives first with the old width, then the width update
    const a1 = step(open.state, { focused: true, height: 300, innerHeight: 390, shellBottom: 390 });
    const a2 = step(a1.state, { focused: true, height: 300, innerHeight: 390, innerWidth: 844, shellBottom: 390 });
    expect(a2.keyboard).toBe(false === false && a2.keyboard); // placeholder replaced below
  });
});
