import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  getSaved,
  addSaved,
  removeSaved,
  isSaved,
  toggleSaved,
  subscribeSaved,
  SAVED_EVENTS_STORAGE_KEY,
} from "@/lib/saved-events";

beforeEach(() => {
  window.localStorage.clear();
});

describe("saved-events store", () => {
  it("returns empty array when storage is empty", () => {
    expect(getSaved()).toEqual([]);
    expect(isSaved("evt-1")).toBe(false);
  });

  it("addSaved persists and isSaved reflects it", () => {
    addSaved("evt-1");
    expect(getSaved()).toEqual(["evt-1"]);
    expect(isSaved("evt-1")).toBe(true);
    expect(window.localStorage.getItem(SAVED_EVENTS_STORAGE_KEY)).toBe(JSON.stringify(["evt-1"]));
  });

  it("addSaved is idempotent (no duplicates)", () => {
    addSaved("evt-1");
    addSaved("evt-1");
    addSaved("evt-1");
    expect(getSaved()).toEqual(["evt-1"]);
  });

  it("addSaved appends additional ids in insertion order", () => {
    addSaved("evt-1");
    addSaved("evt-2");
    addSaved("evt-3");
    expect(getSaved()).toEqual(["evt-1", "evt-2", "evt-3"]);
  });

  it("removeSaved drops the id and leaves others intact", () => {
    addSaved("evt-1");
    addSaved("evt-2");
    removeSaved("evt-1");
    expect(getSaved()).toEqual(["evt-2"]);
    expect(isSaved("evt-1")).toBe(false);
    expect(isSaved("evt-2")).toBe(true);
  });

  it("removeSaved on missing id is a no-op", () => {
    addSaved("evt-1");
    removeSaved("does-not-exist");
    expect(getSaved()).toEqual(["evt-1"]);
  });

  it("toggleSaved flips state and reports new state", () => {
    const r1 = toggleSaved("evt-1");
    expect(r1).toEqual({ saved: true, ids: ["evt-1"] });
    expect(isSaved("evt-1")).toBe(true);
    const r2 = toggleSaved("evt-1");
    expect(r2).toEqual({ saved: false, ids: [] });
    expect(isSaved("evt-1")).toBe(false);
  });

  it("ignores empty / falsy ids", () => {
    addSaved("");
    expect(getSaved()).toEqual([]);
    expect(isSaved("")).toBe(false);
  });

  it("recovers from corrupt JSON by treating as empty", () => {
    window.localStorage.setItem(SAVED_EVENTS_STORAGE_KEY, "not-json{");
    expect(getSaved()).toEqual([]);
    addSaved("evt-1");
    expect(getSaved()).toEqual(["evt-1"]);
  });

  it("recovers from non-array JSON by treating as empty", () => {
    window.localStorage.setItem(SAVED_EVENTS_STORAGE_KEY, JSON.stringify({ a: 1 }));
    expect(getSaved()).toEqual([]);
  });

  it("strips non-string and duplicate entries on read", () => {
    window.localStorage.setItem(
      SAVED_EVENTS_STORAGE_KEY,
      JSON.stringify(["a", 42, null, "a", "b", undefined, ""]),
    );
    expect(getSaved()).toEqual(["a", "b"]);
  });

  it("subscribeSaved fires listener on mutation and unsubscribes cleanly", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSaved(listener);
    addSaved("evt-1");
    expect(listener).toHaveBeenCalledTimes(1);
    removeSaved("evt-1");
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    addSaved("evt-2");
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
