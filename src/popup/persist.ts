// Option-held state for the popup. While Option (Alt off macOS) is down, every
// per-tab Close button shows Persist instead, and acting on one persists the tab.

import { persistHint } from '../lib/oldTabs';

const HELD = 'opt-held';
let wired = false;

/**
 * The hint text for this platform's modifier key
 */
export function persistTitle(): string {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return persistHint(nav.userAgentData?.platform ?? nav.platform ?? '');
}

/**
 * Show or clear the swapped labels on the body
 */
function setHeld(on: boolean): void {
  document.body.classList.toggle(HELD, on);
}

/**
 * Start tracking the Option key; keyup is lost when focus leaves, so blur and hiding reset it
 */
export function initOptionState(): void {
  if (wired) return;
  wired = true;
  /**
   * Set the swapped labels from the Option state of an event
   */
  const sync = (e: KeyboardEvent | MouseEvent): void => setHeld(e.altKey);
  document.addEventListener('keydown', sync);
  document.addEventListener('keyup', sync);
  document.addEventListener('pointermove', sync);
  document.addEventListener('pointerover', sync);
  document.addEventListener('click', sync);
  window.addEventListener('blur', () => setHeld(false));
  document.addEventListener('visibilitychange', () => setHeld(false));
}

/**
 * Both labels stacked in one grid cell, so the button keeps one width as the label swaps
 */
export function labelPair(closeText: string, persistText: string): HTMLElement {
  const pair = document.createElement('span');
  pair.className = 'lab';
  const a = document.createElement('span');
  a.className = 'lab-close';
  a.textContent = closeText;
  const b = document.createElement('span');
  b.className = 'lab-persist';
  b.textContent = persistText;
  pair.append(a, b);
  return pair;
}

/**
 * Make a Close button persist on Option-click or Option+Enter, adding the hint and its accessible description
 */
export function bindClose(b: HTMLButtonElement, close: () => void, persist: () => void): void {
  const hint = persistTitle();
  b.classList.add('opt-swap');
  b.title = hint;
  b.setAttribute('aria-description', hint);
  b.addEventListener('click', (e) => (e.altKey ? persist() : close()));
  b.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.altKey) return;
    e.preventDefault();
    persist();
  });
}
