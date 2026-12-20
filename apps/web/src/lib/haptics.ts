/**
 * One light tap for gestures such as long-press selection. Uses the Vibration
 * API where it exists. iOS Safari has none and no reliable alternative, so
 * there it does nothing. Respects prefers-reduced-motion; never throws.
 */
export function hapticTick(): void {
  if (typeof window === "undefined" || typeof navigator === "undefined") return;
  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (typeof navigator.vibrate === "function") navigator.vibrate(10);
  } catch {
    // Haptics are decoration; never break the gesture.
  }
}
