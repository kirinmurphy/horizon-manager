import type { KeyboardEvent } from "react";

/** Whether this is Enter by itself, and not the one that finishes a word in an input
 * method, such as for Japanese. Safari tells that one only by its code. */
export function isEnter(event: KeyboardEvent): boolean {
  const { isComposing, keyCode } = event.nativeEvent;
  return event.key === "Enter" && !event.shiftKey && !isComposing && keyCode !== 229;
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
