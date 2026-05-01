// Tiny localStorage-backed "save / bookmark" store for events.
// v1: just toggle per event id. We deliberately avoid syncing to Supabase or
// adding a dedicated /saved page — the on-card toggle is the experiment;
// promote to a real saved page only after we see the localStorage key being
// populated in the wild.

const KEY = "sg-today-saved-events";

function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function readRaw(): string[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Defensive: coerce to strings, drop falsy/duplicates
    const seen = new Set<string>();
    const out: string[] = [];
    for (const v of parsed) {
      if (typeof v !== "string" || !v) continue;
      if (seen.has(v)) continue;
      seen.add(v);
      out.push(v);
    }
    return out;
  } catch {
    return [];
  }
}

function writeRaw(ids: string[]): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(ids));
  } catch {
    // Quota exceeded / Safari private-mode etc — silently degrade.
  }
}

export function getSaved(): string[] {
  return readRaw();
}

export function isSaved(id: string): boolean {
  if (!id) return false;
  return readRaw().includes(id);
}

export function addSaved(id: string): string[] {
  if (!id) return readRaw();
  const current = readRaw();
  if (current.includes(id)) return current;
  const next = [...current, id];
  writeRaw(next);
  notify();
  return next;
}

export function removeSaved(id: string): string[] {
  if (!id) return readRaw();
  const current = readRaw();
  if (!current.includes(id)) return current;
  const next = current.filter((x) => x !== id);
  writeRaw(next);
  notify();
  return next;
}

export function toggleSaved(id: string): { saved: boolean; ids: string[] } {
  if (isSaved(id)) {
    const ids = removeSaved(id);
    return { saved: false, ids };
  }
  const ids = addSaved(id);
  return { saved: true, ids };
}

// In-tab event hook: components can subscribe so the nav badge + the card
// toggle stay in sync when one of them mutates the store. localStorage's
// "storage" event only fires across tabs, so we ship our own in-tab signal.
const EVENT_NAME = "sg-today:saved-events:change";

function notify(): void {
  if (!isBrowser()) return;
  try {
    window.dispatchEvent(new CustomEvent(EVENT_NAME));
  } catch {
    // CustomEvent unsupported (very old runtime / SSR) — best-effort only.
  }
}

export function subscribeSaved(listener: () => void): () => void {
  if (!isBrowser()) return () => {};
  const handler = () => listener();
  window.addEventListener(EVENT_NAME, handler);
  // Cross-tab updates piggyback on the native storage event.
  const storageHandler = (e: StorageEvent) => {
    if (e.key === KEY) listener();
  };
  window.addEventListener("storage", storageHandler);
  return () => {
    window.removeEventListener(EVENT_NAME, handler);
    window.removeEventListener("storage", storageHandler);
  };
}

export const SAVED_EVENTS_STORAGE_KEY = KEY;
