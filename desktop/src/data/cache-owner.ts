// WHOSE copy of the server data this machine holds (desktop 0.1.53, offline package G1).
//
// Until 0.1.53 the management cache (~/data/cache: workspace, events list, show bundles)
// was wiped on EVERY sign-out - also when nobody pressed anything: auth-js signs the app
// out by itself when a refresh is rejected (the refresh token revoked from another
// device, a password change). Opened at a venue the next day, that took every prepared
// show off the laptop at the moment there was no internet to get it back.
//
// Now a session that dies ON ITS OWN keeps the cache, and this marker carries the
// shared-device privacy rule instead: the cache belongs to ONE account, and the moment
// a DIFFERENT account is let in (adoptCacheOwner, called before the gate opens), the
// old account's copy is wiped first. Nothing reads the cache without a session or a
// stored one, and the stored one is gone after a rejection, so the kept copy is shown
// to nobody until that same account signs back in.
//
// The marker sits OUTSIDE the cache's own `cueiq:cache:` prefix on purpose: clearCache()
// must not take it, or the next account would look like an old install.
//
//   absent      - an install from before 0.1.53 (it wiped on every sign-out, so its
//                 cache can only be the account signed in now): adopt, keep the cache.
//   ""          - released by a deliberate sign-out: whoever comes next starts clean
//                 (a read that was still in flight at the sign-out may have written
//                 after the wipe - this catches it).
//   "<user id>" - that account's copy: the same id keeps it, any other id wipes it.
//
// Any storage error wipes the cache: privacy first, a show can be prepared again.
import { clearCache } from "./cache";

export const CACHE_OWNER_KEY = "cueiq:cache-owner";

/** Make `userId` the owner of the cached data, wiping it first when it belongs to
 *  anyone else (or to nobody after a deliberate sign-out). Call BEFORE the app renders
 *  anything for that account. */
export function adoptCacheOwner(userId: string): void {
  try {
    const owner = window.localStorage.getItem(CACHE_OWNER_KEY);
    if (owner === userId) return;
    if (owner !== null) clearCache();
    window.localStorage.setItem(CACHE_OWNER_KEY, userId);
  } catch {
    clearCache();
  }
}

/** A deliberate sign-out: the cache was just wiped and belongs to nobody now. */
export function forgetCacheOwner(): void {
  try {
    window.localStorage.setItem(CACHE_OWNER_KEY, "");
  } catch {
    /* the cache is already wiped; an adopt that cannot read the marker wipes again */
  }
}

/** Is a signed-out account's show data still on this machine? (The login screen says
 *  so.) True only when a marker names an account and some cached data is still there. */
export function hasKeptCacheOwner(): boolean {
  try {
    const owner = window.localStorage.getItem(CACHE_OWNER_KEY);
    if (!owner) return false;
    for (let i = 0; i < window.localStorage.length; i++) {
      if (window.localStorage.key(i)?.startsWith("cueiq:cache:")) return true;
    }
    return false;
  } catch {
    return false;
  }
}
