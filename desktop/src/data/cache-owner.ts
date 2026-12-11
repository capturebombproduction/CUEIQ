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
//   absent      - an install from before 0.1.53. It wiped on every sign-out, so a
//                 cache under the STORED session it boots with is that account's:
//                 adopt and keep it (fromStoredSession). A FRESH sign-in with no
//                 marker had nobody signed in before it - anything cached is a read
//                 that landed after 0.1.52's wipe: wipe.
//   ""          - released by a deliberate sign-out: whoever comes next starts clean
//                 (a read that was still in flight at the sign-out may have written
//                 after the wipe - this catches it).
//   "<user id>" - that account's copy: the same id keeps it, any other id wipes it.
//
// A marker that cannot be READ wipes the cache: privacy first, a show can be prepared
// again. One that cannot be WRITTEN (storage full - writeCache fills it to the quota on
// purpose) first makes room the way the cache does, past shows' bundles first, and
// wipes only when nothing may be dropped: an unmarked cache would pass to the next
// account.
import { clearCache, dropOneOldBundle } from "./cache";

export const CACHE_OWNER_KEY = "cueiq:cache-owner";

/** Make `userId` the owner of the cached data, wiping it first when it belongs to
 *  anyone else (or to nobody after a deliberate sign-out). Call BEFORE the app renders
 *  anything for that account. `fromStoredSession`: the account is the one this machine
 *  booted with (see the note on an absent marker above). */
export function adoptCacheOwner(
  userId: string,
  { fromStoredSession = false }: { fromStoredSession?: boolean } = {}
): void {
  let owner: string | null;
  try {
    owner = window.localStorage.getItem(CACHE_OWNER_KEY);
  } catch {
    clearCache();
    return;
  }
  if (owner === userId) return;
  if (owner !== null || !fromStoredSession) clearCache();
  if (writeMarker(userId)) return;
  for (let i = 0; i < 100 && dropOneOldBundle(); i++) {
    if (writeMarker(userId)) return;
  }
  clearCache();
  writeMarker(userId);
}

function writeMarker(userId: string): boolean {
  try {
    window.localStorage.setItem(CACHE_OWNER_KEY, userId);
    return true;
  } catch {
    return false;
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
