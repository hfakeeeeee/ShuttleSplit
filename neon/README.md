# ShuttleSplit Neon production migration

Official site: https://hfakeeeeee.github.io/ShuttleSplit/

The owner authorized direct deployment to the official site, with a separate
Neon project for this app. No trial site or paid-plan upgrade is used.

## Target and data

Project `purple-firefly-76091418` (ShuttleSplit), AWS Singapore, PostgreSQL 18.
The default branch is `production` (`br-little-shape-bijeudfd`);
`target.json` pins the actual endpoint.
Cloudflare Worker `shuttlesplit-api` holds the database URL and server secrets.
The browser receives only the public API URL. The SQL schema is private, RLS
enabled, and has no public grants or browser Data API.

Firebase source: `shuttersplit-cccfe`, Firestore `(default)`.
The consistent snapshot contains 72 documents: 56 players, 7 teams, 5 sessions,
1 billing month, 1 settings document, and 2 private diagnostics entries. There
are no planned sessions or subcollections in the source snapshot. All source
document IDs, raw Firestore field representations, normalized data, attendance,
skills, fees, payment flags, and any stored dispatch state are retained.
The settings password is unchanged. One registered email account and 466
anonymous identity mappings are retained; the app's ordinary data is shared,
so it does not have Syncbox-style per-room anonymous ownership.

Read-only export uses one server read timestamp for collection enumeration,
document pages, and subcollections. Raw fields are stored alongside normalized
JSONB; unsupported field types and unknown collections fail explicitly.
Backups, credentials, and generated fixtures stay in ignored `.migration/` and
`.env.*.local`; never copy these files into the published frontend.

## Runtime and identity

`build:neon` selects the Neon service/auth adapters at build time and removes
Firebase SDKs, Firebase endpoints, and the old client-side Settings password
from the browser artifact. `build:firebase` retains the previous backend.
`scripts/verify-build.mjs` validates either artifact and rejects PostgreSQL URLs.

Settings unlock now obtains an opaque, expiring editor session from the server.
The same password is used; it is a Worker secret, not a Neon frontend constant.
Locking revokes this session. Editor tokens stay in memory, so reload locks the
app as before. Ordinary writes require this session; diagnostics require a
separate registered-user session.

Diagnostics preserves the existing Firebase email/password identity provider.
Only the Worker calls Firebase Auth, then checks the imported UID/email allowlist
and issues a separate opaque Neon session. Passwords and Firebase ID/refresh
tokens are never saved in Neon or returned to the browser. Thus the browser
does not need Firebase connectivity, but diagnostics sign-in still depends on
Firebase Auth being reachable from Cloudflare. Successful real-password login
requires user verification; no user's password was guessed or obtained.
The normal shared app and Settings unlock operate independently of Firebase.

A hibernating Durable Object broadcasts collection invalidations over WebSocket;
only changed subscribed collections are fetched. There is no database polling
while idle. Reconnection refreshes subscriptions, and an invalidation arriving
during an active read queues another refresh. Private diagnostics contents are
never included in the public invalidation stream.
The hub serializes mutations. Match actions use the existing shared business
logic with authoritative server-side players, server timestamps, document
versions, and compare-and-swap retries. Fee edits preserve dispatch; deleting
a month atomically removes its sessions/plans and billing record.

## Validation

- All 23 existing unit/UI tests pass.
- Frontend and Worker TypeScript checks pass.
- Both backend production builds pass, including ESLint under `CI=true`.
- Actual Neon import dry-run rolled back, then import and full document/raw-field/
  account comparison succeeded. The importer refuses to overwrite a populated DB.
- Live API checks passed: unauthorized writes/private reads denied, wrong unlock
  rejected, WebSocket invalidation, concurrent duplicate match starts, finishing
  a match, fee edits preserving dispatch, month deletion, and token revocation.
- Two isolated Chrome contexts passed read counts, locked controls, unlock,
  team creation/realtime/delete, reload, relock, and Match Control rendering.
  No Firebase browser requests or uncaught browser errors occurred.
- Tests create uniquely named temporary data and clean their own fixtures;
  a subsequent full comparison confirms original user documents are unchanged.
- QR images remain in `public/images` and are included in the site build.

## Deployment and fallback

The repository's existing Pages source remains `gh-pages`. The new Deploy
ShuttleSplit workflow checks/tests both backends, then publishes Neon on pushes
to `main`; manual dispatch can select `firebase`. GitHub repository secrets
contain the encrypted existing Firebase configuration for this fallback.
The previous published branch revision remains in Git history.

After official-site verification, Neon was backed up and
`node scripts/firebase-source-lock.mjs freeze` was applied. The post-lock
Firebase export still compares exactly against Neon. This changed write rules
only, preserving reads and source records.
Rules backup and original release ID are ignored private artifacts.

Firebase and Neon are not bidirectionally synchronized. Before fallback, reconcile
new Neon writes, restore the saved Firebase rules with
`node scripts/firebase-source-lock.mjs restore`, then dispatch `backend=firebase`.
Simply switching the build exposes the old Firebase snapshot. Never blindly
reimport over current Neon data or erase browser state as part of a rollback.

Useful commands (run at repository root):

```
node scripts/firebase-export.mjs
node --env-file=.env.migration.local scripts/migrate-neon.mjs dry-run SNAPSHOT
node --env-file=.env.migration.local scripts/migrate-neon.mjs import SNAPSHOT
node --env-file=.env.migration.local scripts/migrate-neon.mjs compare SNAPSHOT
node --env-file=.env.migration.local scripts/migrate-neon.mjs backup
node --env-file=.env.migration.local scripts/test-api.mjs
node --env-file=.env.migration.local scripts/test-browser.mjs
```

For browser verification, the default URL is localhost; set `SHUTTLE_TEST_BASE`
to the official URL to test the published build. These live tests require the
ignored Worker secret file and clean up only their generated fixtures.

## Production result

Release commit: `d3d05f174e827adbeb455b7fa1d66d3bdaf91e3b`.
[Successful deployment workflow](https://github.com/hfakeeeeee/ShuttleSplit/actions/runs/46471465452).
Published `gh-pages` commit: `aa17d6e57d8a6cc2756fe55cc60d9ef347c0bdd5`.
Previous `gh-pages` commit: `c313af22646733718a0b3c5417886590fb0e4701`.

The official HTML and Neon JavaScript return HTTP 200. All three existing QR
images return HTTP 200. The two-browser write/realtime/reload/lock test passed
on the official site with zero Firebase requests and no uncaught browser errors.
Its temporary team and editor sessions were removed. The existing source
documents and account mappings compare exactly after source locking.
Diagnostics login with the user's real password has not been exercised;
the identity provider was reachable and rejected an intentionally invalid
password, while the API denied unauthenticated access to diagnostics data.
