import "@testing-library/jest-dom/vitest";

// jsdom doesn't ship ResizeObserver. Filter pills use it to recompute the
// visible/overflow split on container resize; for unit tests we just need
// the constructor to exist.
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
