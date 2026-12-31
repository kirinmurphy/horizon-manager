import type { KeyboardEvent } from "react";

/** Whether an input method, such as for Japanese, takes this key for the word it is
 * putting together. Safari tells the last one only by its code. */
export function isComposing(event: globalThis.KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

/** Whether this is Enter by itself, and not the one that finishes such a word. */
export function isEnter(event: KeyboardEvent): boolean {
  return event.key === "Enter" && !event.shiftKey && !isComposing(event.nativeEvent);
}

/** Presses the button that submits the form of a box with several lines, where Enter
 * would add one. */
export function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
  if (!isEnter(event)) return;
  event.preventDefault();
  event.currentTarget.form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
}

/** Whether a finger is the main way to use this device. Its keyboard has no
 * Shift+Enter, and covers half the screen. */
export function isTouchFirst(): boolean {
  return matchMedia("(pointer: coarse)").matches;
}
