import { describe, it, expect, beforeEach, vi } from "vitest";
import { writeCache, readCache, clearCache } from "./cache";
import {
  CACHE_OWNER_KEY,
  adoptCacheOwner,
  forgetCacheOwner,
  hasKeptCacheOwner,
} from "./cache-owner";

// The real cache module underneath (no mock): what matters is which keys survive.
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("cache owner — whose show data this machine holds", () => {
  it("the marker lives outside the cache prefix, so clearCache never takes it", () => {
    window.localStorage.setItem(CACHE_OWNER_KEY, A);
    writeCache("event:1", { x: 1 });
    clearCache();
    expect(readCache("event:1")).toBeNull();
    expect(window.localStorage.getItem(CACHE_OWNER_KEY)).toBe(A);
  });

  it("no marker + the stored session at boot (an install from before 0.1.53): adopt and keep the cache", () => {
    writeCache("event:1", { x: 1 });
    adoptCacheOwner(A, { fromStoredSession: true });
    expect(readCache("event:1")).toEqual({ x: 1 });
    expect(window.localStorage.getItem(CACHE_OWNER_KEY)).toBe(A);
  });

  it("the same account keeps its copy", () => {
    adoptCacheOwner(A);
    writeCache("event:1", { x: 1 });
    adoptCacheOwner(A);
    expect(readCache("event:1")).toEqual({ x: 1 });
  });

  it("a different account wipes the old copy first, then owns the cache", () => {
    adoptCacheOwner(A);
    writeCache("event:1", { x: 1 });
    writeCache("events:t:g", [1]);
    adoptCacheOwner(B);
    expect(readCache("event:1")).toBeNull();
    expect(readCache("events:t:g")).toBeNull();
    expect(window.localStorage.getItem(CACHE_OWNER_KEY)).toBe(B);
  });

  it("after a deliberate sign-out even the same account starts clean (a late write is caught)", () => {
    adoptCacheOwner(A);
    clearCache();
    forgetCacheOwner();
    writeCache("events:t:g", [1]); // a read still in flight at the sign-out lands
    adoptCacheOwner(A);
    expect(readCache("events:t:g")).toBeNull();
    expect(window.localStorage.getItem(CACHE_OWNER_KEY)).toBe(A);
  });

  it("storage that cannot be read wipes the cache", () => {
    writeCache("event:1", { x: 1 });
    const real = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, k: string) {
      if (k === CACHE_OWNER_KEY) throw new Error("broken");
      return real.call(this, k);
    });
    adoptCacheOwner(A);
    vi.restoreAllMocks();
    expect(readCache("event:1")).toBeNull();
  });

  it("hasKeptCacheOwner: true only when a named owner AND cached data are both still here", () => {
    expect(hasKeptCacheOwner()).toBe(false);
    adoptCacheOwner(A);
    expect(hasKeptCacheOwner()).toBe(false); // nothing cached
    writeCache("event:1", { x: 1 });
    expect(hasKeptCacheOwner()).toBe(true);
    clearCache();
    forgetCacheOwner();
    writeCache("event:1", { x: 1 });
    expect(hasKeptCacheOwner()).toBe(false); // released by a deliberate sign-out
  });
});

// Review of Q1 (2026-12-11): writeCache fills storage up to its quota on purpose, so
// the marker's own write can be the one that does not fit. Wiping the OWNER's shows
// for that is the wrong way round: make room the way the cache itself does (past
// shows' bundles first), and wipe only when nothing can be dropped.
describe("cache owner — a full storage", () => {
  const quota = () => new DOMException("full", "QuotaExceededError");

  function fullUntilABundleGoes() {
    const realSet = Storage.prototype.setItem;
    const realRemove = Storage.prototype.removeItem;
    let full = true;
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, k: string) {
      if (k.startsWith("cueiq:cache:event:")) full = false;
      return realRemove.call(this, k);
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === CACHE_OWNER_KEY && full) throw quota();
      return realSet.call(this, k, v);
    });
  }

  it("drops a long-past show's bundle to fit the marker - the owner's coming shows stay", () => {
    writeCache("event:old", { event: { event_date: "2020-01-01" } });
    writeCache("event:soon", { event: { event_date: "2999-01-01" } });
    writeCache("events:t:g", [1]);
    fullUntilABundleGoes();
    adoptCacheOwner(A, { fromStoredSession: true });
    vi.restoreAllMocks();
    expect(readCache("event:old")).toBeNull();
    expect(readCache("event:soon")).not.toBeNull();
    expect(readCache("events:t:g")).toEqual([1]);
    expect(window.localStorage.getItem(CACHE_OWNER_KEY)).toBe(A);
  });

  it("nothing to drop → wiped (privacy first: an unmarked cache would pass to the next account)", () => {
    writeCache("event:soon", { event: { event_date: "2999-01-01" } });
    fullUntilABundleGoes();
    adoptCacheOwner(A, { fromStoredSession: true });
    vi.restoreAllMocks();
    expect(readCache("event:soon")).toBeNull();
  });
});

// Review of Q1: "no marker = the signed-in account's cache" holds for the account whose
// stored session the upgraded app boots with. A FRESH sign-in on a machine with no
// marker had nobody signed in before it - 0.1.52 wiped at that sign-out, so anything
// still cached is a read that landed after the wipe. Wipe it.
describe("cache owner — no marker and a fresh sign-in", () => {
  it("wipes", () => {
    writeCache("events:t:g", [1]);
    adoptCacheOwner(A);
    expect(readCache("events:t:g")).toBeNull();
    expect(window.localStorage.getItem(CACHE_OWNER_KEY)).toBe(A);
  });
});
