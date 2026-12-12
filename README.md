# Ordieu

**0.1.0-dev.6 — Generation-pinned local moderation engine and first-class SDK.** Includes an optional host-driven Discord adapter; no Discord network client, HTTP service, or third-party runtime dependencies. Requires Node.js 22.13+ (tested on 22.16.0). Node 22 may print an experimental SQLite warning.

Read [SDK.md](SDK.md) for typed integrations, durable event replay and idempotent creation. Read [VERSIONING.md](VERSIONING.md) for custom release identities and local store binding. Existing dev.5-format stores require explicit adoption.

## Quick start

```sh
npm test
npm run test:types # requires TypeScript 5.8.3
npm run check
node examples/local.mjs
node app.js --local data/ordieu.sqlite help
```

Use a **new database path** for the guild-scoped engine. The original legacy database is not included in this npm archive. The previous `npm start` / `--demo`, `--data`, `--sqlite`, and `--migrate-json` commands still work with the legacy engine. See [LEGACY.md](LEGACY.md).

## Local command-line workflow

```sh
node app.js --local data/ordieu.sqlite guild official official-id Ordieu
node app.js --local data/ordieu.sqlite guild register guild-a "Major League Esports" MLE
node app.js --local data/ordieu.sqlite guild register guild-b "Elevate" EBA
node app.js --local data/ordieu.sqlite case guild-a create amillo "Spam"
node app.js --local data/ordieu.sqlite case guild-b create user2 "Harassment"
node app.js --local data/ordieu.sqlite case guild-a close CASE-0001
node app.js --local data/ordieu.sqlite case guild-a history CASE-0001
node app.js --local data/ordieu.sqlite case guild-b list
node app.js --local data/ordieu.sqlite telemetry counters
node app.js --local data/ordieu.sqlite telemetry events
node app.js --local data/ordieu.sqlite export guild-a guild-a-export.json
```

Each guild starts at `CASE-0001`. Both cases can coexist because their UUIDs, guild IDs and qualified references differ. The first two creations followed by a closure yield `{closed:1, created:2, events:3, reasonUpdated:0, reopened:0}`.

For interactive use:

```sh
node app.js --local data/ordieu.sqlite shell
```

Enter one JSON array of string arguments per line, for example `["case","guild-a","list"]`, `["case","guild-a","reopen","CASE-0001"]`, `["guild","list"]`. Enter `exit` to quit. Use `help` as a JSON command (`["help"]`) or the standalone command. The shell shares the same persisted database. Use the CLI's local `help` for all commands. The export command refuses to overwrite an existing file.

**Trust model:** anyone able to invoke the CLI or directly read/write the database is a local administrator. The CLI attributes actions to `local:<OS username>` and does not claim to verify Discord users or permissions. Do not expose it to untrusted remote callers. Restrict database access using OS permissions. A new database is created with mode 0600 where supported.

## JavaScript API

```js
import { Ordieu } from './src/index.js';

// Demonstration only: use trusted host identity and authorization adapters.
const admin = Object.freeze({ id: 'local-admin' });
const ordieu = new Ordieu({
    database: 'data/ordieu.sqlite', // defaults to :memory:
    authenticate: context => context === admin
        ? { actorId: admin.id, actorType: 'user' } : undefined,
    authorize: ({ context, action, guildId, actor, input }) => context === admin,
});
try {
    // Registration requires an authorized context and is not automatically idempotent.
    let guild = await ordieu.guilds.get('guild-a');
    if (!guild) guild = await ordieu.guilds.register(admin, {
        id: 'guild-a', name: 'Major League Esports', requestedToken: 'MLE'
    });
    const record = await guild.cases.create(admin, {
        username: 'amillo', reason: 'Spam',
        subjectUserIds: ['subject-id'], assignedModeratorIds: ['moderator-id']
    });
    await guild.cases.updateReason(admin, record.reference, 'Repeated spam');
    await guild.cases.close(admin, record.reference);
    await guild.cases.reopen(admin, record.reference);
    console.log(await guild.cases.get(admin, record.reference));
    console.log(await guild.cases.history(admin, record.reference));
    console.log(await guild.cases.statistics(admin));
    console.log(await guild.data.export(admin));
    console.log(await ordieu.telemetry.counters(admin));
} finally { ordieu.close(); }
```

A guild handle binds the guild scope once; do not supply a second guild ID on operations. Local references, matching qualified references and positive integer case numbers are accepted. `getById(context, uuid)` additionally resolves a UUID within the guild. Unknown cases return `undefined` on lookup/history and throw on mutation. Repeated closure, reopening an already open case, or updating to the same reason returns `false` and does not allocate an event. `list(context, filter?)` accepts exact `status`, `username`, `reason`, and `subjectUserId` filters. Subject IDs and assigned moderator IDs are preserved. The optional `onCommitted(action,payload)` callback runs only after successful SQLite commit; errors in it do not reverse a committed operation. It is a trusted internal hook, not a durable outbox.

### Authorization

Both adapters are mandatory for the new API. `authenticate(context)` must resolve to a verified `{actorId, actorType}` with type `user`, `automation` or `system`; untrusted callers must never be able to invent their actor. `authorize({context, actor, action, guildId, input})` must return exactly `true`. Global actions have `guildId: null` except rename/retire; case operations and exports have the target guild ID. Actions: `guild.register`, `guild.list`, `guild.rename`, `guild.retire`, `guild.publicAccess`, `guild.phase`, `token.reserve`, `case.create`, `case.close`, `case.reopen`, `case.updateReason`, `case.get`, `case.list`, `case.statistics`, `case.history`, `case.events`, `guild.export`, `telemetry.read`. Handle lookup (`guilds.get(id)`, `getByToken(token)`) exposes registry metadata within the trusted local process, not case data. Reacquire a handle after renaming to see the latest name. Retired handles cannot access case data. A host must enforce any additional per-case policies. Tokens and UUIDs are not credentials.

## Tokens and access phases

| Phase | Format | Valid combinations | External availability before allocations |
| --- | --- | ---: | ---: |
| Early | 3 uppercase alphanumeric | 45,630 | 45,629 (`ORD` reserved) |
| Public | 4 uppercase alphanumeric | 1,561,950 | 1,561,950 minus additional reservations |

No character may appear more than twice; at most two may be digits. Requested valid available tokens take priority, then ordered name matches, unordered name matches, random letters, and finally random alphanumeric tokens. Name matching uses uppercase NFKD-normalized ASCII letters/digits from the guild name, including repeated characters only as they appear in the name. A bad or occupied request falls through, rather than failing registration. `allocateToken` reports its strategy. Selection and persistence occur inside the same transaction. `ORD` is never issued by external allocation; `guild official` explicitly registers it once, even if public access has begun. Renaming never changes a token. Retirement keeps the token and data permanently allocated; no automatic reassignment. A token can be requested when registering, but there is no post-registration replacement.

```sh
node app.js --local data/ordieu.sqlite token validate AA1
node app.js --local data/ordieu.sqlite token reserve SYS "Internal use"
node app.js --local data/ordieu.sqlite phase public
```

`phase public` is irreversible through the API. The 25-guild early-access target is not enforced as a quota. Existing three-character tokens remain valid; ordinary new registrations then use four characters. The validator checks structure and the default reserved `ORD`, not live availability. API helpers: `isValidToken`, `validateToken`, `allocateToken`, `TOKEN_CAPACITY`.

## Case reference system

| Local number | Public reference |
| ---: | --- |
| 1 | `CASE-0001` |
| 9,999 | `CASE-9999` |
| 10,000 | `CASE-a0000` |
| 20,000 | `CASE-b0000` |
| 269,999 | `CASE-z9999` |
| 270,000 | `CASE-aa0000` |
| 7,030,000 | `CASE-aaa0000` |

The numeric integer is authoritative for sorting and allocation. Each alphabetic prefix is a bijective base-26 block of 10,000. `caseReference(number)`, `encodeCaseNumber(number)`, `decodeCaseNumber(reference)` and `qualifiedCaseReference(guild,number)` support round-trip conversion up to `Number.MAX_SAFE_INTEGER`. The public reference is guild-local; `MLE-CASE-a0000` qualifies it for administrative use. Case UUIDs are immutable. Global creation numbers and event/action sequences are stored separately and not returned with ordinary new case records.

## Persistence, integrity and telemetry

The original seven `ordieu_*` tables, including metadata, separate guild registration, guild counters, reservations, cases, audit events and global counters. Schema version 3 adds sealed release and idempotency tables and is identified by SQLite PRAGMAs and exact schema checks. UUIDs are primary case keys, and `(guild_id, case_number)` is unique. Every mutation holds a SQLite `BEGIN IMMEDIATE` transaction through allocation, case/history update and seal update. A failed mutation rolls back all changes. Case histories retain the original event schema and the original replay validator is reused for mutation validation. `global_event_number` orders committed case mutations; `action_sequence` independently counts creations, closures, reopenings and reason updates. Registry updates and reads do not increment moderation counters. Telemetry event pages use `after` (exclusive) and `limit` (1–10,000). Exports include a SHA-256 digest and only the guild's own case histories; global sequences are not exported.

Set `ORDIEU_AUDIT_KEY` to at least 32 bytes for optional HMAC authentication when creating a new database, or pass `auditKey` to the API. Keep the same key for all later access; missing/wrong keys or a digest mismatch fail closed. Unsigned databases provide accidental-corruption detection, not protection from a malicious party with file write access. There is no key rotation or rollback protection mechanism. The digest is computed over all relational rows on each transaction, and operations use synchronous SQLite; this is deliberately a local foundation, not yet suitable for high-throughput network deployment. Maintain backups and keep the audit key separate.

## Migrate existing data without guessing guild identity

1. Back up the old SQLite/JSON database and stop legacy writers. Leave the source unchanged.
2. Copy `examples/migration-map.json` to a separate file and replace the placeholder values with actual guild IDs/names. Map each case whose old `guildId` was null using its legacy numeric case number. Include every existing non-null guild in `guilds`; existing IDs cannot be remapped.
3. Choose a destination path that does not exist:

```sh
node app.js --local data/ordieu.sqlite migrate sqlite data/cases.sqlite my-mapping.json
# JSON source instead:
node app.js --local data/ordieu.sqlite migrate json data/cases.json my-mapping.json
```

For signed legacy input set `ORDIEU_SOURCE_AUDIT_KEY`; `ORDIEU_AUDIT_KEY` controls signing of the new database. The explicit `ORDIEU_ALLOW_LEGACY_UNSIGNED=1` option permits v1/v2 unsigned input with a source key under the previous rules. The API equivalent is `migrateLegacy({source,destination,format,mapping,sourceAuditKey,auditKey})`.

Migration validates the original data, preserves UUIDs, actor IDs, subject/moderator IDs, timestamps and per-case histories, assigns contiguous local numbers in original global creation order and saves the old references. It reconstructs global event order deterministically using available timestamps, original creation order and per-case ordering; the old data cannot prove exact cross-case operation order. The new destination is published atomically and never overwrites an existing file. The original bundled database has one case without a guild; no mapping has been guessed for it.

## Scope

See [MANIFEST.md](MANIFEST.md) for implemented components and deliberate limits. The dev.4 engine remains available for compatibility and is documented in [LEGACY.md](LEGACY.md). Case merge/split/connect/disconnect, investigations, archives and external moderation actions are future domain work; Discord and HTTP integration are expressly excluded from this local release.
