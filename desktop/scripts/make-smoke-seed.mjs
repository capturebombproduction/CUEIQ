// Builds the localStorage seed for the OFFLINE self-test of the packaged app.
//
//   node desktop/scripts/make-smoke-seed.mjs <out.json>
//
// The packaged .exe is then launched with CUEIQ_SMOKE_SEED_FILE pointing at that
// file, CUEIQ_SMOKE_OFFLINE=1 and CUEIQ_SMOKE_EXPECT=signed-in — which reproduces
// the one condition CI never tested and พี่ has to fly to a venue to find: a
// laptop cold-booting with an expired session and no internet.
//
// ⚠️ NOTHING HERE IS A CREDENTIAL. The token is unsigned and long expired, the user
// id is a fixed all-zeros-ish uuid, and the whole point is that the network is cut
// so it is never presented to anything. It grants nothing: RLS is server-side, and
// an offline boot only ever shows what is already cached on that machine.
//
// Kept as a script rather than a heredoc inside the workflow because its shape has
// to agree with desktop/src/data/stored-session.ts — and that agreement is checked
// by a unit test (desktop/src/data/stored-session.test.ts), so a drift fails in
// seconds instead of twenty minutes into a release build.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

/** The Supabase URL the desktop bundle is BUILT with, resolved the same two ways
 *  desktop/vite.config.ts resolves it: the env var if set, else the literal default
 *  baked into that file. Exported because the smoke's network-cut probe has to aim
 *  at a host that would REALLY resolve if the cut failed (see run-smoke.mjs).
 *
 *  ⚠️ DERIVED, NOT COPIED, and that is the whole point. This used to be the hardcoded
 *  string "kewyqqxohckurwuepucv" with a comment explaining that a stale ref is fine
 *  because "the app's own stored-session scan opens the offline pass anyway". That is
 *  true — getStoredSessionUser() matches any `sb-*-auth-token` key — and it is exactly
 *  why a drift here is INVISIBLE: I seeded a deliberately wrong ref and the airplane
 *  scenario still passed, green, with zero console errors, because supabase-js never
 *  recognised the entry and therefore never even attempted the failing refresh. The
 *  faithful venue sequence (supabase-js finds the session → tries to refresh → the cut
 *  network fails it → answers null → the app falls back to its own scan) had silently
 *  stopped being the thing under test. Deriving it means a project move breaks this in
 *  a 50ms unit test instead of quietly weakening the only offline gate we have. */
function resolveSupabaseUrl() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) return process.env.NEXT_PUBLIC_SUPABASE_URL;
  const configPath = new URL("../vite.config.ts", import.meta.url);
  const source = fs.readFileSync(configPath, "utf8");
  const m = source.match(/NEXT_PUBLIC_SUPABASE_URL[\s\S]{0,240}?\?\?\s*"(https:\/\/[^"]+)"/);
  if (!m) {
    // Loud on purpose. A silent fallback here is the defect: it would keep the smoke
    // green while aiming it at a project that no longer exists.
    throw new Error(
      "make-smoke-seed: could not read the default NEXT_PUBLIC_SUPABASE_URL out of " +
        "desktop/vite.config.ts. The seed's project ref and the smoke's network probe " +
        "both come from it — fix the pattern here, do not hardcode a ref."
    );
  }
  return m[1];
}

export const SMOKE_SUPABASE_URL = resolveSupabaseUrl();
const DEFAULT_PROJECT_REF = new URL(SMOKE_SUPABASE_URL).hostname.split(".")[0];

const b64url = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");

/** What the seeded machine "remembers" — asserted by name and by count in the
 *  smoke, so a cache the app fails to read shows up as a specific mismatch rather
 *  than as a vaguely emptier screen. */
export const SMOKE_TENANT_NAME = "Smoke Label";
export const SMOKE_EVENT_COUNT = 2;
/** The show whose whole bundle the "blackhole" scenarios plant (`withBundle`) - the
 *  one a venue laptop prepared the day before and then opens on a dead wifi. */
export const SMOKE_BUNDLE_EVENT_ID = "00000000-0000-4000-8000-000000000031";

export function buildSmokeSeed({
  projectRef = DEFAULT_PROJECT_REF,
  userId = "00000000-0000-4000-8000-000000000001",
  email = "smoke@cueiq.invalid",
  tenantId = "00000000-0000-4000-8000-000000000011",
  groupId = "00000000-0000-4000-8000-000000000021",
  // Expired hours ago, which is exactly the state of a laptop last online before
  // the drive to the venue. auth-js reads expires_at, not the token's own claims,
  // but a syntactically valid JWT keeps every other code path on its normal branch.
  expiresAt = 1700000000,
  // The handover scenario plants ONLY the session and lets the app fill every
  // cueiq:cache entry itself against the local stub, which is the one thing
  // hand-seeding can never prove. Same session, same ids, so both scenarios end up
  // asserting against the same world.
  authOnly = false,
  // A session the app can actually USE, rather than one it can only recognise
  // offline. The default is expired on purpose (that is what a laptop holds after
  // the drive to the venue); the handover needs one that supabase-js will attach to
  // a live read without first attempting a refresh it cannot complete.
  live = false,
  // Also plant ONE show's full bundle (`cueiq:cache:event:<id>`, as
  // ~/data/event-bundle.ts writes it) - what "เตรียมทุกงานที่จะถึง" leaves on disk. Only
  // the blackhole scenarios ask for it; every other scenario's world is unchanged.
  withBundle = false,
} = {}) {
  if (live) expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const accessToken = [
    b64url({ alg: "HS256", typ: "JWT" }),
    b64url({ sub: userId, email, role: "authenticated", exp: expiresAt, aud: "authenticated" }),
    "not-a-real-signature",
  ].join(".");

  const group = {
    id: groupId,
    tenant_id: tenantId,
    name: "Smoke Band",
    color: "#A62A1C",
    skin: null,
    exempt_from_deadline: false,
    self_photo: false,
    contact_name: null,
    contact_phone: null,
    created_at: "2026-01-01T00:00:00.000Z",
  };

  // ⚠️ This key is DERIVED, not invented: ~/data/events-list.ts builds
  // `events:<tenantId>:<viewable group ids, sorted, comma-joined>`, and the viewable
  // set comes from permissions. An "admin" tenant role is label-wide, so it sees
  // every group in the workspace — here, the one below. Get this wrong and the app
  // boots perfectly and shows zero shows, which is exactly the failure the smoke's
  // exact-count assertion exists to catch.
  const eventsKey = `cueiq:cache:events:${tenantId}:${[group.id].sort().join(",")}`;

  const event = (n, date) => ({
    id: `00000000-0000-4000-8000-00000000003${n}`,
    tenant_id: tenantId,
    group_id: group.id,
    name: `Smoke Show ${n}`,
    event_date: date,
    venue: "Smoke Venue",
    status: "approved",
    is_template: false,
    is_practice: false,
    created_at: "2026-01-01T00:00:00.000Z",
    groups: { name: group.name, color: group.color, exempt_from_deadline: false },
  });

  const session = {
    [`sb-${projectRef}-auth-token`]: JSON.stringify({
      access_token: accessToken,
      token_type: "bearer",
      expires_in: 3600,
      expires_at: expiresAt,
      refresh_token: "smoke-refresh-token",
      user: {
        id: userId,
        aud: "authenticated",
        role: "authenticated",
        email,
        app_metadata: {},
        user_metadata: {},
        created_at: "2026-01-01T00:00:00.000Z",
      },
    }),
  };
  // The handover plants this and NOTHING else, then watches the app write the rest.
  if (authOnly) return session;

  const bundleEntry = {};
  if (withBundle) {
    const { groups: _listJoin, ...row } = event(1, "2026-12-01");
    if (row.id !== SMOKE_BUNDLE_EVENT_ID) throw new Error("make-smoke-seed: bundle id drifted");
    bundleEntry[`cueiq:cache:event:${row.id}`] = JSON.stringify({
      event: {
        ...row,
        event_type: "idol",
        show_start_time: "18:00:00",
        hard_out_time: null,
        notes: null,
        map_url: null,
        costume_theme: null,
        share_token: null,
        share_expires_at: null,
        deadline: null,
        deadline_note: null,
        last_run_seconds: null,
        last_run_at: null,
        created_by: null,
        updated_at: "2026-01-01T00:00:00.000Z",
        group,
      },
      schedule: [],
      setlist: [
        {
          id: "00000000-0000-4000-8000-000000000041",
          tenant_id: tenantId,
          event_id: row.id,
          kind: "mc",
          title: "Smoke MC",
          duration_seconds: 60,
          buffer_before_seconds: 0,
          buffer_after_seconds: 0,
          mic_slots: [],
          notes: null,
          sort_order: 0,
          song_id: null,
        },
      ],
      micMap: [],
      members: [],
      songs: [],
      lineup: [],
      role: "admin",
    });
  }

  return {
    ...session,
    // ~/data/workspace.ts only serves this when cached.user.id === the stored
    // session's id — the shared-band-device owner check. The two ids MUST agree.
    "cueiq:cache:workspace": JSON.stringify({
      user: { id: userId, email, name: "Smoke Operator" },
      membership: { tenant_id: tenantId, role: "admin" },
      tenant: {
        id: tenantId,
        name: SMOKE_TENANT_NAME,
        slug: "smoke",
        logo_url: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      groups: [group],
      groupRoles: [],
      perms: { tenantRole: "admin", groupRoles: [] },
    }),
    [eventsKey]: JSON.stringify([event(1, "2026-12-01"), event(2, "2026-12-02")]),
    ...bundleEntry,
  };
}

// CLI: only when run directly, so the unit test can import the builder. pathToFileURL
// rather than string-building a file:// URL — on Windows the drive letter and the
// backslashes make the hand-rolled version silently never match.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2];
  if (!out) {
    console.error("usage: node make-smoke-seed.mjs <out.json>");
    process.exit(2);
  }
  fs.writeFileSync(out, JSON.stringify(buildSmokeSeed(), null, 2), "utf8");
  console.log(`wrote smoke seed to ${out}`);
}
