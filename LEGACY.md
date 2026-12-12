# Ordieu

A JavaScript moderation case-management project. **Version 0.1.0-dev.4** adds commit-coordinated lifecycle events, audit integrity verification, identity fields, and worker-backed relational SQLite persistence.

## Requirements and quick start

Node.js 22.13 or newer (verified with 22.16.0). No third-party runtime dependencies. SQLite uses the built-in `node:sqlite` module, which emits an experimental-feature warning on Node 22.16.0.

```sh
npm ci
npm test
npm start                         # four sample cases, in memory only
npm run dev                       # watch the in-memory demo
npm start -- --data data/cases.json # report JSON state; no demo records
npm start -- --sqlite data/cases.sqlite # report SQLite state; no demo records
npm start -- --help
npm run check                     # tests and npm package dry run
```

Persistent modes only report the stored cases: JSON mode does not create or rewrite a file, and SQLite mode does not create a missing database or modify an existing one. The CLI is not an interactive moderation console. Invalid data exits with a nonzero status and is not silently replaced.

## CaseManager

```js
import { CaseManager, statuses } from "./src/index.js";

const moderator = { actorId: "mod-123", actorType: "user" };
const manager = new CaseManager({ strict: true, requireActor: true });
const record = manager.createCase("amillo", "Spam", moderator);
manager.updateCaseReason(record.caseNumber, "Repeated spam", moderator);
manager.closeCase(record.caseNumber, moderator);
console.log(manager.getCasesByStatus(statuses.closed));
console.log(manager.getCaseHistory(record.caseNumber));
```

Cases contain `username`, `reason`, `caseNumber`, `status`, `caseId`, `reference`, `guildId`, `subjectUserIds` and `assignedModeratorIds`. Usernames are display metadata, not account identifiers. The primary collection is a `Map<number, Case>`; lookup is typically constant-time, with no dependence on consecutive IDs. Numbering starts at 1; `currentCase` is the highest assigned number; until explicit tombstones are implemented, all numbers from 1 through that counter must be present. New cases never reuse an earlier number within a manager or a correctly advanced persisted store. A conflicting unsaved draft's case number is provisional until its save succeeds. New cases are open by default.

| Method | Returns |
| --- | --- |
| `createCase(username, reason, actor?, identity?)` | New case; throws `ValidationError` for invalid inputs. |
| `getCase(caseNumber)` | Matching case or `undefined`. |
| `getCaseById(caseId)` | Matching UUID or `undefined`. |
| `getCasesByGuild(guildId)` | Cases associated with the specified guild. |
| `getCasesBySubject(userId, guildId?)` | Cases associated with a stable subject user ID, optionally scoped to a guild. |
| `getCases()` | All retained cases, in case-number order. |
| `updateCaseStatus(caseNumber, status, actor?)` | `true` if changed; `false` if missing, invalid status, or unchanged (see strict mode). |
| `closeCase(caseNumber, actor?)` | Result of updating status to closed. |
| `reopenCase(caseNumber, actor?)` | Result of updating status to open. |
| `updateCaseReason(caseNumber, reason, actor?)` | `true` if changed; `false` if missing, invalid reason, or unchanged (see strict mode). |
| `getCasesByStatus(status)` | Cases with exact status. |
| `getCasesByUsername(username)` | Cases with exact username. |
| `getCasesByReason(reason)` | Cases with exact reason. |
| `getCaseNumbers()` | All retained IDs, in case-number order. |
| `getUniqueUsernames()` | Case-sensitive usernames in first-seen order among retained cases. |
| `getCaseStatistics()` | Counts of open, closed and total cases. |
| `getCaseHistory(caseNumber)` | Independent history entries in sequence order, or `undefined`. |
| `toSnapshot()` | Independent, JSON-compatible v3 snapshot. |
| `CaseManager.fromSnapshot(snapshot, options?)` | New manager restored from validated v1, v2 or v3 data. |

Returned cases and history entries are copies. Filtering copies only matched records, and statistics count directly without copying cases. Failed or redundant updates do not create audit events. Reasons can still be corrected after closure. No deletion, merge or split operations are implemented; sparse snapshots are rejected until an explicit, audited retention or tombstone model exists.

### Errors and strict mode

Existing update methods still return `false` for missing cases, invalid status/reason or redundant operations by default. With `strict: true`, missing cases, invalid statuses, and invalid reasons throw; redundant changes still return `false`. Invalid creation, invalid actor, or invalid clock values always throw when a mutation would otherwise occur. Lookups still return `undefined` for missing cases.

- `ValidationError` extends `TypeError` for invalid data, actors and snapshots.
- `CaseNotFoundError` identifies a missing case in strict mode.
- `InvalidStatusError` extends `ValidationError` for invalid statuses in strict mode.
- `StorageError` wraps storage/format failures; inspect `error.cause` for the original error.
- `StorageConflictError` extends `StorageError` for a stale or unbound manager attempting to overwrite an existing store. Reload before reapplying changes.

## Audit history (snapshot v3)

Each case has an append-only in-memory history of successful changes. The sequence begins at 1 and increments per case. It establishes logical order even when the wall clock is adjusted; it is **not a global event ordering across different cases**.

Example closure entry:

```json
{
  "type": "statusUpdated",
  "sequence": 2,
  "timestamp": "2026-12-07T06:30:00.000Z",
  "actorId": "mod-123",
  "actorType": "user",
  "previousStatus": "open",
  "status": "closed"
}
```

Actors supplied by callers must have a nonempty string `actorId` and `actorType` of `user`, `automation` or `system`. With `requireActor: true`, each actual mutation requires an actor, either explicitly or via the constructor's `actor` option. For compatibility, the default manager permits unattributed changes (`actorId: null`, `actorType: "unknown"`); it never invents an identity. Legacy events have `actorType: "imported"` and null actor IDs. Neither reserved type is accepted as a newly supplied actor. This low-level manager provides attribution, not authentication. Use `CaseService` for application-facing commands and supply trusted authentication and authorization adapters (see below).

`timestamp` is a canonical UTC timestamp, nondecreasing within each case. If the clock rolls backward, the recorded timestamp stays at the previous timestamp and `observedTimestamp` preserves the actual backward clock reading. The optional `clock: () => Date` constructor setting supports deterministic tests. The validator rejects reversed recorded timestamps, invalid sequence numbers, invalid actor fields, and inconsistent event replay.

### Identity and compatibility

```js
const record = manager.createCase("display-name", "Spam", moderator, {
    guildId: "123456789012345678",
    subjectUserIds: ["234567890123456789"],
    assignedModeratorIds: ["345678901234567890"]
});
console.log(record.caseId, record.reference); // UUID, ORD-CASE-0001
```

New UUIDs are randomly generated. Human-readable references are unique **within one store**, not across independent stores; use the UUID for cross-store references. Identity fields are immutable in this release, copied defensively, and treated as opaque nonempty strings (not verified Discord snowflakes). The service adapter must verify subject/guild identity and permissions. Legacy/demo cases have a null guild and empty subject/moderator lists; no identities are invented. Legacy UUIDs are derived deterministically from immutable creation data so repeated loads/migrations preserve them; independently created legacy records with identical creation data may share a UUID. Do not combine legacy stores without checking identity collisions.

Snapshot v3 contains `version`, `currentCase`, `cases`, `history` and `integrity`. The validator normalizes record order, checks unique case numbers and UUIDs, requires a complete numbered sequence and replays every case's history to its current state. Valid dense v1 and v2 snapshots migrate in memory; v1 actors become `imported`, v2 attribution is preserved. Legacy gaps and reversed timestamps are rejected, not silently repaired. A backup and an explicit recovery plan are required for sparse legacy files. Once saved, v3 is incompatible with dev.3 writers.

### Integrity and keyed audit verification

Every v3 snapshot has a SHA-256 digest over canonical normalized data, including actor attribution, all history, case identities and the counter. An altered actor or missing record invalidates the digest. **A plain digest is not protection against an attacker who can recompute it.** To detect deliberate storage tampering, configure a separate secret key:

```js
import { SQLiteStorage } from "./src/index.js";
const storage = new SQLiteStorage("data/cases.sqlite", {
    auditKey: process.env.ORDIEU_AUDIT_KEY // provision a random secret of at least 32 bytes
});
```

In production require that the secret is actually present before constructing the storage. Both backends accept `auditKey` (string or bytes, minimum 32 bytes); generate a high-entropy secret, for example 32 random bytes encoded as hex, and keep it outside the database and backups. Configured storage uses HMAC-SHA-256 over the complete canonical snapshot, including its digest. Incorrect keys, altered MACs and unsigned v3 snapshots are rejected; signed data cannot be loaded without the key. `CaseManager.fromSnapshot(raw, { auditKey })` can also verify a signed export. `toSnapshot()` is a structural export with a digest, not a signed export. Committed identities and history prefixes are checked on each ordinary save, even without a key.

For a trusted legacy v1/v2 import into keyed storage only, temporarily set `allowLegacyUnsigned: true` (CLI: `ORDIEU_ALLOW_LEGACY_UNSIGNED=1`); save the migrated data to sign it, then disable the flag. Never leave it enabled on an operational signed store: it permits unsigned legacy input. CLI uses `ORDIEU_AUDIT_KEY`; without that variable, new stores are unsigned. Existing unsigned v3 stores require a deliberately reviewed offline export/reimport to adopt signing, not an automatic trust upgrade. Signing cannot authenticate legacy history retroactively. HMAC is not a digital signature or nonrepudiation mechanism; it cannot detect restoration of an older correctly signed backup, or defeat someone with the key or control of the application. Use independent trusted backups/checkpoints if rollback detection is required. Neither backend encrypts data.

## Storage backends

`SnapshotStorage` defines the common asynchronous `load(options?)` / `save(manager)` interface. `CaseStorage` is the compatible JSON implementation. `SQLiteStorage` is the recommended backend for cooperating concurrent writers on a local disk. The backend is selected by the application, not inferred from a file extension.

```js
import { SQLiteStorage, StorageConflictError } from "./src/index.js";

const storage = new SQLiteStorage("data/cases.sqlite");
const moderator = { actorId: "mod-123", actorType: "user" };
const manager = await storage.load({ strict: true, requireActor: true });
const record = manager.createCase("amillo", "Spam", moderator);
manager.closeCase(record.caseNumber, moderator);
try {
    await storage.save(manager);
} catch (error) {
    if (error instanceof StorageConflictError) {
        // Another writer won. Load fresh state, review intent, and reapply as appropriate.
        // Do not reuse a provisional ID or blindly retry this stale snapshot.
        console.error(error.message);
    } else {
        throw error;
    }
}
```

Use `new CaseStorage("data/cases.json")` for the same interface with JSON. Loading a missing store returns a new manager without creating files. Existing empty or whitespace-only JSON files are rejected as invalid; they are never silently initialized. `save()` captures the snapshot immediately; operations for the same resolved path and backend are queued in invocation order within the process. An independently loaded manager carries a revision token associated with its store. If another writer commits first, saving the stale manager fails instead of silently overwriting the other writer's records. A new or imported manager may initialize an empty store but cannot replace an initialized store it did not load. Loading again creates a fresh manager; a conflict does not magically roll back or merge the original manager's in-memory edits.

### JSON backend

- Cooperative cross-process lock directory `<path>.lock` covers revision comparison and replacement. The default timeout is five seconds (configurable with `{ lockTimeout: 5000 }`).
- Writes use an exclusive temporary file in the same directory, mode `0600` on supported systems, file synchronization, then atomic rename. A new UUID revision is stored in the JSON file; the revision token is a digest of the full file, so outside edits are detected before a normal save.
- A process crash may leave a lock directory. After verifying that **all writers are stopped**, an operator may remove the stale directory, inspect temporary files and retry. Never remove an active writer's lock. Temporary files and locks are cleaned up on ordinary failure paths where possible.
- All writers must cooperate, use the same resolved store path and run on a filesystem supporting atomic directory creation and rename. Do not mix legacy writers, manual file edits, aliases/hard links or network filesystems with concurrent dev.4 writes. Directory metadata is not fsynced, so power-loss durability is not guaranteed.

### SQLite backend

- Built-in Node SQLite operations run in a separate worker thread per read/save, including busy-lock waits. A five-second busy timeout, full synchronous mode and `BEGIN IMMEDIATE` coordinate writes; read transactions provide a consistent snapshot.
- `ordieu_meta` stores revision, snapshot version, counter and integrity/MAC; `ordieu_cases` stores individual case rows (UUID unique, guild indexed); `ordieu_events` stores individual history entries keyed by case number and sequence. Only new cases, changed case state, new events and metadata are written on ordinary saves. Existing audit rows are never rewritten by the normal save path.
- `PRAGMA application_id = 0x4f524449` (`ORDI`) and `PRAGMA user_version = 1` identify the schema. An unrelated or unsupported database is rejected, including an existing blank database. A dev.3 database is recognized only when its unmarked schema consists of the exact legacy `ordieu_snapshot` table. On the first successful save, its data is migrated transactionally to the new tables. Loading alone never migrates it. Keep a backup and stop old writers first.
- New files are initialized in a restrictive-permission temporary database and published with an exclusive hard link, so an existing destination is not overwritten. Use a local filesystem that supports hard links, atomic file operations and SQLite locking. A crash may leave an orphan temporary file; do not remove files belonging to an active writer. Directory metadata is not explicitly fsynced.
- The manager still loads/validates the full dataset and builds a full canonical snapshot per save; revision comparison and audit verification also scan the full dataset. Subject and moderator arrays and event payloads remain JSON within their own rows. This is an incremental relational storage improvement, not a production-scale query architecture. Main-thread snapshot construction and validation can still consume CPU on large datasets.

### Migrate JSON to SQLite

Stop legacy writers, back up the JSON file, and run:

```sh
npm start -- --migrate-json data/cases.json --sqlite data/cases.sqlite
npm start -- --sqlite data/cases.sqlite
```

The source must already exist and is never modified. The destination must be separate and uninitialized; migration refuses an existing snapshot, even an empty one, and refuses unrelated databases. Valid dense v1/v2 and v3 source snapshots are supported. Signed sources require the correct audit key; a keyed legacy import additionally requires the explicit temporary opt-in described above. Review the migrated report and keep the source backup. Do not continue writing to both copies as if they were one store.

## Lifecycle events and the application service

```js
const storage = new SQLiteStorage("data/cases.sqlite");
const manager = await storage.load({ strict: true, requireActor: true });
manager.on("caseCreated", ({ case: record, entry }) => {
    console.log(`Committed ${record.reference}`, entry.sequence);
});
manager.on("listenerError", ({ event, error }) => console.error(event, error));
manager.createCase("amillo", "Spam", moderator);
await storage.save(manager); // event fires only after this snapshot commits
```

Managers created by `storage.load()` queue lifecycle events until a successful save. A conflict or failed commit emits none of the captured events. Concurrent saves capture their own event batches, and acknowledged events are not emitted twice. Payloads have frozen case and history copies (including nested identity arrays). Restoration emits nothing. Standalone `new CaseManager()` and `fromSnapshot()` still emit immediately for in-memory use; use `{ deferEvents: true }` for an imported manager that will be saved and notify listeners only after commit. An immediate event cannot be undone later by saving. Do not connect standalone events to Discord actions.

Lifecycle events remain `caseCreated`, `caseClosed`, `caseReopened` and `caseReasonUpdated`. Listener failures are isolated and reported via `listenerError` or process warnings; async listeners are not awaited. A successful commit is not rolled back by a listener error. Event delivery is **not durable or exactly-once across crashes**. A crash after committing but before notifying can lose a notification; use `caseId` plus `entry.sequence` as a stable idempotency key for downstream consumers. A transactional outbox and retry worker remain future work.

### CaseService

Use the application boundary instead of passing user-controlled actor fields directly to the manager. Supply both trusted adapters; the library deliberately does not implement Discord login or permissions itself.

```js
import { CaseService, SQLiteStorage } from "./src/index.js";

// These functions are application adapters you must implement against trusted
// authentication/session/Discord interaction and guild permissions data.
const service = new CaseService(new SQLiteStorage("data/cases.sqlite"), {
    authenticate: async context => verifiedActorFromContext(context),
    authorize: async ({ context, actor, command, case: existingCase }) =>
        canModerate(context, actor, command, existingCase),
    onCommitted: async (event, payload) => notifyAfterCommit(event, payload)
});

await service.execute(trustedContext, {
    action: "createCase", username: "amillo", reason: "Spam",
    identity: { guildId: "guild-id", subjectUserIds: ["subject-id"] }
});
```

`authenticate` must reject unverified contexts or return a validated `{ actorId, actorType }`; `authorize` must return exactly `true` for permitted actions and must enforce guild boundaries, subject identity and moderator permissions. `execute` refuses caller-supplied actor fields, loads fresh state, applies a strict attributed mutation, saves and only then calls `onCommitted`. Supported actions are `createCase`, `closeCase`, `reopenCase` and `updateCaseReason`; updates take `caseNumber` and (for reason updates) `reason`. Conflicts are returned to the caller; reload and reauthorize before retrying. No-op commands return false without saving. Direct `CaseManager` access remains a trusted low-level API, not an authentication boundary.

## Package and structure

The npm package has a public library entry point (`src/index.js`), an `ordieu` CLI binary, Node engine constraints, explicit included files and a dependency-free lockfile. It remains marked `private` to avoid accidentally publishing a development release. To test an install locally:

```sh
npm pack
npm install /absolute/path/to/ordieu-0.1.0-dev.4.tgz
npx --no-install ordieu --help
```

The library can then be imported from `ordieu` rather than internal source paths.

```text
app.js
src/
  index.js
  run.js
  cases/
    audit.js
    caseManager.js
    caseService.js
    identity.js
    integrity.js
    errors.js
    snapshot.js
    statuses.js
  storage/
    snapshotStorage.js
    caseStorage.js
    sqliteStorage.js
    sqliteWorker.js
    appendOnly.js
  types/case.js
test/
  advanced.test.js
  caseManager.test.js
  caseStorage.test.js
  dev3.test.js
  dev4.test.js
  run.test.js
```

## Learning roadmap and remaining limits

The original 17 learning topics remain demonstrated. Exercise 06 now uses `Map` for the primary case collection as well as for histories. Sets, filtering, errors, promises, async/await, filesystem operations, event-driven architecture and snapshot replay remain visible in the source. Dev.3 adds versioned migrations, sequence-based audit validation, optimistic concurrency, interprocess synchronization, SQLite transactions and npm packaging.

Dev.4 adds commit-aware notifications, a trusted application adapter boundary, optional keyed audit integrity, stable case identity and worker-backed incremental relational storage. Run `npm run coverage` for Node's coverage report. The regression suite covers both backends, process races, conflict notifications, audit forgery, legacy migration, unrelated databases, lock responsiveness and CLI failure paths.

This is still a development project: no actual Discord authentication adapter, production authorization policy, transactional outbox, independent rollback checkpoint, deletion/tombstones, case merging/splitting, relation graph, evidence archive, interactive commands, encryption or production deployment/load testing is included. Do not commit real moderation records. Use backups, restrict access, provision audit secrets independently, and review operational requirements before production deployment.
