/**
 * One light tap for gestures such as long-press selection. Uses the Vibration
 * API where it exists; iOS Safari has none, but toggling a `switch` checkbox
 * (iOS 18+) through its label gives the system haptic. Always best effort.
 */
export function hapticTick(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (typeof navigator.vibrate === "function") {
      navigator.vibrate(10);
      return;
    }
    const label = document.createElement("label");
    label.setAttribute("aria-hidden", "true");
    label.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("switch", "");
    input.tabIndex = -1;
    label.append(input);
    document.body.append(label);
    label.click();
    label.remove();
  } catch {
    // Haptics are decoration; never break the gesture.
  }
}
