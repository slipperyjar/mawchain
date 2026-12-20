import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

/** Desktop by default; tests flip `mobile` to get the card layout (MOBILE_QUERY of @degen/ui). */
export const media = { mobile: false };

// DOM stubs only for jsdom suites (OG function tests run in the node environment).
if (typeof window !== 'undefined') {
  // jsdom has no layout engine: give elements a size so virtualized tables render rows.
  Object.defineProperties(HTMLElement.prototype, {
    offsetHeight: { configurable: true, get: () => 600 },
    offsetWidth: { configurable: true, get: () => 1200 },
    clientHeight: { configurable: true, get: () => 600 },
    clientWidth: { configurable: true, get: () => 1200 },
  });
  HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 600,
      right: 1200,
      width: 1200,
      height: 600,
      toJSON: () => ({}),
    };
  };

  class ResizeObserverStub {
    constructor(private cb: ResizeObserverCallback) {}
    observe(target: Element) {
      this.cb(
        [{ target, contentRect: target.getBoundingClientRect() } as ResizeObserverEntry],
        this as never,
      );
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= function () {};
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;

  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('max-width: 767px') ? media.mobile : false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}
