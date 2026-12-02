// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setFocusMode } from './focus';

const HIDE_CLASSES = [
  'live-game-start-component',
  'live-game-over-component',
  'user-tagline-username',
  'user-tagline-rating',
  'user-rating',
] as const;

const tick = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 30));

afterEach(() => {
  setFocusMode(false);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('setFocusMode', () => {
  it('hides and restores matching elements', () => {
    const rated = document.createElement('div');
    rated.className = 'user-rating';
    rated.style.display = 'inline-block';
    const tagline = document.createElement('span');
    tagline.className = 'user-tagline-username';
    const untouched = document.createElement('div');
    document.body.append(rated, tagline, untouched);

    setFocusMode(true);
    expect(rated.style.display).toBe('none');
    expect(tagline.style.display).toBe('none');
    expect(untouched.style.display).toBe('');

    setFocusMode(false);
    expect(rated.style.display).toBe('inline-block');
    expect(tagline.style.display).toBe('');
  });

  it('is a no-op when toggled to the current state', () => {
    const el = document.createElement('div');
    el.className = 'user-rating';
    document.body.appendChild(el);

    setFocusMode(false);
    expect(el.style.display).toBe('');

    setFocusMode(true);
    setFocusMode(true);
    expect(el.style.display).toBe('none');

    setFocusMode(false);
    setFocusMode(false);
    expect(el.style.display).toBe('');
  });

  it('hides elements added later via MutationObserver', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    setFocusMode(true);

    const added = document.createElement('div');
    const child = document.createElement('div');
    child.className = 'live-game-over-component';
    added.appendChild(child);
    document.body.appendChild(added);

    await tick();
    expect(child.style.display).toBe('none');

    setFocusMode(false);
    expect(child.style.display).toBe('');
  });

  it('only hides each element once and keeps the first display value', () => {
    const el = document.createElement('div');
    el.className = 'user-tagline-rating';
    document.body.appendChild(el);

    setFocusMode(true);
    expect(el.style.display).toBe('none');

    document.body.appendChild(el.cloneNode());
    setFocusMode(false);
    expect(el.style.display).toBe('');
  });
});
