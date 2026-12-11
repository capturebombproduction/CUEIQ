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

  it("no marker (an install from before 0.1.53): adopt and keep the cache", () => {
    writeCache("event:1", { x: 1 });
    adoptCacheOwner(A);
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
