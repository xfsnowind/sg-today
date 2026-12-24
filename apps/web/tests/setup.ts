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

// jsdom doesn't ship Worker either. lib/admin/rule-sandbox.ts runs admin rule bodies
// in one, so this stand-in runs the worker script in-process and unit tests get
// real results. It isolates nothing: e2e/test15-admin-rule-sandbox.spec.ts
// covers isolation in a real browser.
if (typeof globalThis.Worker === "undefined") {
  type OnMessage = ((event: { data: unknown }) => void) | null;
  globalThis.Worker = class {
    onmessage: OnMessage = null;
    onerror = null;
    #live = true;
    #inside: { onmessage: OnMessage; postMessage: (data: unknown) => void };

    constructor(url: string | URL) {
      const href = String(url);
      this.#inside = {
        onmessage: null,
        postMessage: (data) => this.#deliver(() => this.onmessage, data),
      };
      new Function("self", decodeURIComponent(href.slice(href.indexOf(",") + 1)))(this.#inside);
    }

    #deliver(target: () => OnMessage, data: unknown) {
      const copy = structuredClone(data);
      setTimeout(() => {
        if (this.#live) target()?.({ data: copy });
      });
    }

    postMessage(data: unknown) {
      this.#deliver(() => this.#inside.onmessage, data);
    }

    terminate() {
      this.#live = false;
    }
  } as unknown as typeof Worker;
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
