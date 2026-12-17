// Pure keyboard/visual-viewport transition shared by every mobile chat composer (Groshly AI chat, Nexeloq CRM).
export const KEYBOARD_MIN = 120;

export type ChatViewportInput = {
  shellBottom: number; height: number; top: number; scale: number;
  innerHeight: number; innerWidth: number; focused: boolean;
};
export type ChatViewportState = { baseline: number; width: number };

// Pure transition: keeps the unfocused baseline in step with the viewport (browser toolbars can shrink it
// without a keyboard), resets it whenever the width changes (rotation, whatever order the events arrive in),
// and never treats pinch zoom as a keyboard.
export function nextChatViewport(state: ChatViewportState, input: ChatViewportInput) {
  const zoomed = input.scale > 1.01;
  let baseline = state.baseline;
  if (input.innerWidth !== state.width) baseline = input.focused ? Math.max(input.innerHeight, input.height) : input.height;
  else if (!input.focused && !zoomed) baseline = input.height;
  const keyboard = !zoomed && input.focused && baseline - input.height > KEYBOARD_MIN;
  const bottom = zoomed ? 0 : Math.max(0, input.shellBottom - input.top - input.height);
  // Any lift over the layout bottom (keyboard or its accessory row) already sits above the home indicator.
  const safeArea = !keyboard && !(input.focused && bottom > 1);
  return { state: { baseline, width: input.innerWidth }, bottom, keyboard, safeArea };
}
