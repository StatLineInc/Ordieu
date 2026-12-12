# Ordieu 0.1.0-dev.6 — SDK and generation/drop release foundation

Implemented from the uploaded dev.5 npm archive and supplied versioning discussion. The installed identity is `dev.6`; v1 is not released.

| Capability | Implementation |
| --- | --- |
| Explicit persistent SDK, exact pin | `src/sdk/index.js`, `src/ordieu.js` |
| TypeScript contracts | `src/index.d.ts`, subpath declarations |
| Custom release grammar, history, lifecycle, planning | `src/versioning/index.js` |
| Sealed local release binding and explicit dev.5-format adoption | `src/storage/guildSQLiteStorage.js` |
| Discord host adapter and context binding | `src/sdk/discord.js` |
| In-memory test identities | `src/sdk/testing.js` |
| Post-commit named events | `src/sdk/events.js` |
| Durable guild-local replay, case paging and transactional create receipts | `src/cases/guildCaseService.js` |
| CLI release inspection and adoption | `app.js`, `src/local.js` |
| SDK and publisher guidance | `SDK.md`, `VERSIONING.md` |
| Runtime regression tests and TypeScript consumer checks | `test/`, `tsconfig.json` |

## Decisions and boundaries

- One private npm package with first-class subpath exports, not multiple unpublished scoped packages. npm version remains a transport identifier. No remote client/server or automatic update infrastructure.
- Future generation histories are validated as metadata only. Every artifact gets a unique consecutive drop number; compatibility and lock are terminal lifecycle transitions as documented (compat allows maintenance, lock does not). No future artifact or support commitment is asserted.
- Store schema 3 is an intentional incompatible development change. Adoption is explicit, transactional, in place; back up first. The old dev.5-format database fixture is synthetic, created by the actual uploaded dev.5 code and included only for tests. Legacy pre-guild interfaces remain separate.
- The input archive omitted the dev.5 test suite and original legacy database. New focused tests are included; prior full coverage cannot be verified. `npm run check` now runs the supplied tests and pack dry-run; original thresholds remain callable with `npm run coverage:strict` but are not a verified gate. Type checks require a separately available TypeScript compiler; validated with 5.8.3. No native Windows or live Discord test was performed.
- Replay supports host-managed at-least-once processing, not a notification broker. Receipt scope is create-only. No domain features beyond the supplied SDK and release foundation were invented.

## Inherited dev.5 manifest (historical, not current claims)

# Ordieu 0.1.0-dev.5 — Local guild foundation

This build implements the guild, token, local numbering, persistence, telemetry and scoped-service milestones from the supplied architecture, consolidating the proposed dev.5–dev.7 work. It introduces no Discord client, HTTP server, network calls, third-party runtime dependencies, or automatic access to external accounts.

| Component | Implementation |
| --- | --- |
| Application root | `src/ordieu.js` |
| Guild registry / scoped handles | `src/guilds/guildManager.js`, `guild.js` |
| Token validation / allocation | `src/guilds/token.js` |
| Guild-bound case service | `src/cases/guildCaseService.js` |
| Expandable references | `src/cases/reference.js` |
| Internal operational telemetry | `src/telemetry/sequence.js`, root telemetry facade |
| Relational SQLite schema v2 | `src/storage/guildSQLiteStorage.js` |
| Explicit legacy migration | `src/storage/guildMigration.js` |
| CLI and interactive local shell | `app.js --local`, `src/local.js` |
| Tests | Existing tests plus `test/dev5.test.js` |
| Runnable example / mapping template | `examples/` |

## Decisions and limits

- The uploaded archive was named dev.5 but declared dev.4 internally; this build uses dev.5 consistently. Legacy APIs and CLI switches remain intact as compatibility interfaces, not as guild-scoped security boundaries.
- The newer expandable reference rule supersedes the earlier simple `CASE-10000` rule. At case 10,000 the public reference becomes `CASE-a0000`.
- Early access is an issuance phase, not a hard 25-guild limit. The target cohort remains operational guidance, not a technical quota. Phase transition is explicit and one-way. `ORD` is reserved for a single explicitly registered official guild; it is never implicitly assigned. Tokens cannot be changed or automatically recycled, including after retirement.
- Authentication is adapter-based. The local CLI trusts the invoking OS account as a privileged operator; it does not simulate Discord permissions. Registry handle lookup returns guild metadata to the trusted process; data operations require authorization. The authorization adapter receives action, guild ID and input; it does not receive a case record. A host that requires finer permissions must enforce them through its own adapter. Raw database/file access is administrative.
- Only successful case mutations increment global event/action counters. Registry mutations and reads are not counted as moderation events. Global telemetry is exposed separately behind an authorization action. Local exports include only the selected guild's case records and history, not platform counters.
- SQLite operations are synchronous and seal all relational data, with optional HMAC authentication. This favors local correctness over high-throughput service workloads. The original worker-backed legacy SQLite interface remains available. The new store does not promise external rollback detection or durable notification delivery. SQLite on Node 22.16 emits an experimental warning.
- Legacy migration makes a new database, preserves UUIDs and per-case history, and records old references. Because legacy data lacks globally ordered mutation IDs, imported global event order is reconstructed from available timestamps and case/creation order, not asserted as historical fact. The bundled legacy database is retained byte-for-byte and its unassigned case is not automatically assigned.
- Merge, split, connect/disconnect, investigations, archives, platform moderation, and network adapters are future domain work. Their semantics are not specified in the supplied proposal; no fake implementations are included.

## Windows compatibility revision

The original Windows run reported two ANSI-output assertion failures and three SQLite `EBUSY` cleanup failures. This revision changes `src/run.js`, `test/run.test.js` and `test/dev5.test.js`, with no schema, data, dependency or API changes. Test cleanup uses reverse acquisition order so open database handles close before directories are deleted. Coverage gates remain 99% lines, 90% branches and 95% functions. Native Windows execution has not been performed; Linux Node.js 22.16.0 checks with `FORCE_COLOR=1` pass. The source archive includes the original legacy database; the companion patch ZIP excludes all database files and is intended for existing installations.
