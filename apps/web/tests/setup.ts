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

// Node 25 ships a built-in `globalThis.localStorage` stub that has no
// `.clear` / `.setItem` methods unless you pass `--localstorage-file`.
// That stub also wins against jsdom's window.localStorage assignment,
// leaving every test that touches localStorage broken. Replace it with
// an in-memory Storage implementation on both window and globalThis.
function makeMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear(): void {
      data.clear();
    },
    getItem(key: string): string | null {
      return data.has(key) ? data.get(key)! : null;
    },
    key(index: number): string | null {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key: string): void {
      data.delete(key);
    },
    setItem(key: string, value: string): void {
      data.set(key, String(value));
    },
  };
}
if (typeof window !== "undefined" && typeof window.localStorage?.clear !== "function") {
  const ls = makeMemoryStorage();
  Object.defineProperty(window, "localStorage", { value: ls, configurable: true, writable: true });
  Object.defineProperty(globalThis, "localStorage", {
    value: ls,
    configurable: true,
    writable: true,
  });
}
