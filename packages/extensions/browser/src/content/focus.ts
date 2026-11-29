import { log } from '../shared/logger';

const HIDE_CLASSES = [
  'live-game-start-component',
  'live-game-over-component',
  'user-tagline-username',
  'user-tagline-rating',
  'user-rating',
] as const;

const HIDE_SELECTOR = HIDE_CLASSES.map((className) => `.${className}`).join(
  ', '
);

const hidden = new Map<HTMLElement, string>();

const hide = (el: HTMLElement): void => {
  if (hidden.has(el)) return;
  hidden.set(el, el.style.display);
  el.style.display = 'none';
};

const hideRoots = (roots: readonly Element[]): void => {
  for (const root of roots) {
    if (root.matches(HIDE_SELECTOR)) hide(root as HTMLElement);
    const matches = root.querySelectorAll<HTMLElement>(HIDE_SELECTOR);
    for (const el of matches) hide(el);
  }
};

const hideAll = (): void => {
  const matches = document.querySelectorAll<HTMLElement>(HIDE_SELECTOR);
  for (const el of matches) hide(el);
};

const restoreAll = (): void => {
  for (const [el, display] of hidden) el.style.display = display;
  hidden.clear();
};

const MutationObserverCtor =
  window.MutationObserver ||
  (window as unknown as { WebKitMutationObserver: typeof MutationObserver })
    .WebKitMutationObserver;

let observer: MutationObserver | null = null;
let scheduledHide = false;
let enabled = false;
const pendingRoots: Element[] = [];

const onNextFrame = (callback: () => void): void => {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(callback);
  } else {
    setTimeout(callback, 16);
  }
};

const scheduleHide = (mutations: MutationRecord[]): void => {
  if (!enabled) return;
  for (const mutation of mutations) {
    for (const node of mutation.addedNodes) {
      if (node instanceof Element) pendingRoots.push(node);
    }
  }
  if (pendingRoots.length === 0 || scheduledHide) return;
  scheduledHide = true;
  onNextFrame(() => {
    scheduledHide = false;
    hideRoots(pendingRoots.splice(0));
  });
};

const observe = (): void => {
  if (observer !== null || !MutationObserverCtor) return;
  observer = new MutationObserverCtor(scheduleHide);
  observer.observe(document, { childList: true, subtree: true });
};

const start = (): void => {
  enabled = true;
  hideAll();
  observe();
  log('focus mode on');
};

const stop = (): void => {
  enabled = false;
  observer?.disconnect();
  observer = null;
  pendingRoots.length = 0;
  restoreAll();
};

export const setFocusMode = (on: boolean): void => {
  if (on === enabled) return;
  if (on) {
    start();
  } else {
    stop();
    log('focus mode off');
  }
};
