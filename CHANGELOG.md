# Changelog

## 0.1.0-dev.6 — First-class SDK and generation/drop versioning

- Explicit persistent SDK pins, typed package subpaths, host-driven Discord adapter and test harness.
- Generation/drop grammar, cumulative history and lifecycle validation, advisory upgrade planning and CLI release identity.
- SQLite schema 3 binds stores to the installed release and seals durable creation receipts. Verified explicit adoption of signed dev.5-format stores.
- Named post-commit event subscriptions, guild-local persisted replay and case pagination.
- New focused tests and strict TypeScript consumer checks. Existing dev.5 test files were absent in the supplied npm tarball.

## 0.1.0-dev.5 — Windows compatibility revision

- Legacy CLI reports explicitly disable ANSI coloring, even when `FORCE_COLOR=1`.
- File-backed dev.5 tests release SQLite handles before removing temporary directories, including on assertion failure. No database schema or data changes.
- Adds three regression tests for forced-color output, immediate SQLite file removal after closure, and local CLI lifecycle and export operations. Coverage thresholds remain unchanged.
- Verified on Linux with Node.js 22.16.0 and `FORCE_COLOR=1`; native Windows verification remains outstanding.

## 0.1.0-dev.5 — Local guild foundation

- Introduces `Ordieu`, immutable guild handles, permanent token registry, explicit early/public phase and reserved official `ORD` token.
- Adds transactional guild-local case numbers, expandable references, UUID-based identity, and separate global event/action counters.
- Adds scoped authorization for case operations, guild exports and internal telemetry, plus optional keyed relational integrity verification.
- Provides local command-line operations and interactive shell, explicit source-preserving legacy migration, examples and release manifest.
- Keeps dev.4 APIs and the original database intact. No Discord or HTTP integration; no unspecified future moderation/domain operations.

## 0.1.0-dev.4

- Storage-backed lifecycle events are dispatched after commit; failed/stale saves emit none. New `CaseService` requires trusted authentication and authorization callbacks. Standalone events remain immediate unless explicitly deferred.
- Snapshot v3 adds a canonical SHA-256 digest, optional externally keyed HMAC-SHA-256, complete case numbering and append-only checks on committed identities/history. Legacy sparse snapshots are rejected.
- Stable UUIDs, readable references, guild IDs, subject user IDs and assigned moderator IDs; deterministic UUID migration for dense v1/v2 records.
- SQLite now uses case, event and metadata tables with incremental writes, schema identity/version PRAGMAs, transactional legacy migration and worker-thread I/O. Unrelated databases and existing blank files are rejected.
- JSON empty/whitespace files are explicitly rejected. CLI verifies signed imports and supports audit-key environment configuration.
- 52 passing tests, including 19 new regression scenarios and updated assertions for intentional changes to snapshot/identity contracts.
- Compatibility: back up old stores, stop older writers and load/save dense legacy data to upgrade. New snapshots and SQLite schemas are not readable by dev.3. No Discord authentication provider or durable notification outbox is included; see README for trust and scaling limits.

## 0.1.0-dev.3

Combined planned dev.3, dev.4 and dev.5 work into one release.

### Core and validation

- Primary case collection refactored to `Map<number, Case>`; direct lookup, no sequential-index assumption.
- v2 snapshots support gaps, normalize case order, preserve the highest assigned number, and reject duplicate or mismatched history IDs.
- Filtering copies only matches; statistics count without allocating defensive case copies.

### Audit and lifecycle

- Per-case event sequence numbers and explicit moderator/system/automation attribution.
- Optional mandatory attribution; old API calls remain usable with a clearly marked unknown actor.
- Strict recorded timestamp chronology and raw clock rollback observations.
- Valid v1 snapshots migrate to v2 with imported attribution; reversed legacy timestamps require review.
- Lifecycle listener failures are isolated and reported, including rejected promises.
- Persistent CLI no longer seeds example cases or implicitly saves; the in-memory demo remains available.

### Storage and packaging

- Shared snapshot storage interface and queued same-path operations.
- JSON optimistic revision checks and cooperative cross-process locking with atomic replacement.
- Transactional SQLite snapshot storage with revision checks, rollback and conflict errors.
- Explicit JSON-to-SQLite migration, refusing overwrite of initialized destinations.
- Package exports, CLI binary, Node >=22.13.0 engine declaration, pack allowlist, lockfile and `npm run check`.
- Updated all 19 original test scenarios (four changed to reflect intentionally revised contracts) and added 14 regression tests including separate-process write races on both backends.

### Compatibility notes

- History entries include new sequence and actor metadata; snapshot version is now 2.
- `StorageConflictError` replaces silent overwrites. Reload and reapply on conflict; there is no automatic merge.
- Lifecycle listener failures no longer propagate out of successful mutations.
- `--data` and `--sqlite` report rather than seed cases. `npm start` / `--demo` remain in-memory examples.
- SQLite is a single-row whole-snapshot design, not normalized tables; database migration does not implement Discord integration or case merge/split commands.
