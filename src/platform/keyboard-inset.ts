import { keyboardInset } from "@/lib/safe-area";
import { getNativePlugin } from "@/platform/runtime";

/**
 * Keeps the field being typed in above the on-screen keyboard. The space the
 * keyboard covers is published as --kb-inset, which the bottom sheets use to
 * lift themselves, and the focused field is scrolled into what is left.
 *
 * Browsers report the keyboard through the visual viewport. The Android app's
 * WebView may not, so the native keyboard plugin's height is read as well.
 */

type KeyboardPlugin = {
  addListener?: (event: "keyboardDidShow" | "keyboardWillHide", listener: (info?: { keyboardHeight?: number }) => void) => unknown;
};

/** Anything smaller is a browser toolbar, not a keyboard. */
const MIN_KEYBOARD_PX = 80;

/** What is still covered when the window has already shrunk by part of the keyboard's height. */
export const uncoveredByResize = (keyboardHeight: number, fullHeight: number, currentHeight: number) =>
  Math.max(0, keyboardHeight - Math.max(0, fullHeight - currentHeight));

const isField = (el: Element | null): el is HTMLElement =>
  !!el && el.matches("input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable=true]");

export function installKeyboardInset(): () => void {
  const root = document.documentElement;
  const vv = window.visualViewport;
  let nativeHeight = 0;
  let fullHeight = window.innerHeight;
  let timer: number | undefined;

  const reveal = (inset: number) => {
    const el = document.activeElement;
    if (!isField(el)) return;
    const box = el.getBoundingClientRect();
    if (box.bottom > window.innerHeight - inset - 12 || box.top < 0) el.scrollIntoView({ block: "center" });
  };

  const update = () => {
    if (!nativeHeight) fullHeight = window.innerHeight;
    // A pinch-zoomed page also has a small visual viewport.
    const visual = vv && vv.scale <= 1.01 ? keyboardInset(window.innerHeight, vv.height, vv.offsetTop) : 0;
    const native = nativeHeight ? uncoveredByResize(nativeHeight, fullHeight, window.innerHeight) : 0;
    const covered = Math.max(visual, native);
    const inset = covered >= MIN_KEYBOARD_PX ? Math.round(covered) : 0;
    root.style.setProperty("--kb-inset", `${inset}px`);
    // After the sheets have moved.
    window.clearTimeout(timer);
    timer = window.setTimeout(() => reveal(inset), 80);
  };

  vv?.addEventListener("resize", update);
  window.addEventListener("resize", update);
  document.addEventListener("focusin", update);
  const plugin = getNativePlugin<KeyboardPlugin>("Keyboard");
  plugin?.addListener?.("keyboardDidShow", (info) => { nativeHeight = info?.keyboardHeight ?? 0; update(); });
  plugin?.addListener?.("keyboardWillHide", () => { nativeHeight = 0; update(); });

  return () => {
    window.clearTimeout(timer);
    vv?.removeEventListener("resize", update);
    window.removeEventListener("resize", update);
    document.removeEventListener("focusin", update);
    root.style.removeProperty("--kb-inset");
  };
}
