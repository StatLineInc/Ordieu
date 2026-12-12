# Ordieu generation/drop release contract

**Implemented in dev.6.** The canonical installed identity is `dev.6`; no v1 artifact exists yet. `0.1.0-dev.6` is the npm transport version, not Ordieu's release policy. Consumers pin the exact tarball/package version and the Ordieu identity independently. Never use caret/tilde or an unqualified latest tag to select production Ordieu.

## Grammar and intent

| Identifier | Meaning |
| --- | --- |
| `dev.N` | Development iteration; no stable generation guarantee |
| `vN@release` | Opening generation, implicit drop 0 |
| `vN@fixK-dropD` | Correction |
| `vN@hotK-dropD` | Optimization without contract changes |
| `vN@polishK-dropD` | Presentation, comments, code readability; functionally unchanged |
| `vN@hardenK-dropD` | Types, IDE behavior, lint, correctness; may tighten invalid behavior |
| `vN@compat-dropD` | Legacy support begins |
| `vN@lock-dropD` | Last artifact; no further drops |

`N`, `K`, `D` are positive safe integers with no leading zeros. Each drop is cumulative and increments `D` once; per-class revision counters start at 1. `compatibility` parses as an alias for `compat`. The example with two `drop7` entries in the supplied discussion is resolved as a unique number per published artifact; lifecycle transitions are themselves drops. No multi-class label is implemented; use the primary maintenance intent and record other changes in the changelog. A polish drop can contain earlier fixes when upgrading from an earlier artifact.

The publisher validates complete histories with `validateHistory` and `validateCatalog`. Catalog entries include `from: 'dev.N'`, declaring the development fast-forward origin. The latest generation is primary, its predecessor is compat, and older generations are locked. Compatibility maintenance can continue until lock. A lock is terminal. These rules describe release metadata, not proof of binary ancestry or semantic compatibility: publishers must verify source lineage, cumulative content, contract tests and classify each change correctly. No generation is fabricated in dev.6.

```js
import { parseRelease, validateHistory, validateCatalog, planUpgrade } from 'ordieu/versioning';
validateHistory(['v1@release', 'v1@fix1-drop1', 'v1@hot1-drop2']);
// Hypothetical future published catalog, not available artifacts:
validateCatalog([
  { from: 'dev.6', history: ['v1@release','v1@compat-drop1','v1@lock-drop2'] },
  { from: 'dev.8', history: ['v2@release','v2@compat-drop1'] },
  { from: 'dev.9', history: ['v3@release'] },
]);
planUpgrade('v1@release','v2@release'); // explicit-redevelopment, automatic:false
```

`planUpgrade` is an advisory label comparison, not an upgrade or proof of ancestry. Use validated publisher history to confirm availability. No future release identifier can be passed to `openSDK` in this build.

## Local contract binding

`openSDK({ release:'dev.6', database:'./local.sqlite', ...adapters })` requires the exact installed release and an explicit persistent path. `Ordieu` remains available for compatibility and memory use; it defaults to the installed release and also checks any supplied pin. A mismatch fails before opening the file. All guild stores created by dev.6 are bound to its release and contract in SQLite schema 3. Release metadata and idempotency receipts are included in the database integrity seal and optional HMAC. The storage layer verifies schema, seal and release identity on every transaction. Neither a future generation nor a different maintenance artifact is accepted automatically. There is no remote update checker, installer or background migration. The pre-guild legacy APIs remain separate compatibility APIs, not release-bound stores.

Existing dev.5-format stores are unbound schema 2. Back up the store, stop all older writers, keep the audit key and explicitly opt in (`adoptDev5: true`, or `ordieu --local path.sqlite adopt-dev5`). The old schema and integrity/HMAC are verified before an atomic in-place schema upgrade. This is a dev.5-format adoption, not evidence of exact historical package provenance. After adoption, dev.5 cannot open that copy; retain the untouched backup. To avoid mutating the original, work on a verified offline copy. No downgrader is provided. Legacy pre-guild migration still creates a new store and requires mapping. Never run generations against the same writable file.

## Publisher / application ownership

Release v1 should be the first contract frozen from the development line. Same-generation drops are optional and cumulative; future adoption logic must be implemented and tested by the target artifact, not assumed by this build. Generation changes may require redevelopment and explicit data migration into a separate store. Keep your exact artifact, lockfile, Node runtime compatibility, backups and audit key. Lock means no further upstream maintenance, including security fixes under this policy; local deployment remains possible but host/runtime/security risks remain yours to manage. No maintenance recommendation feed or release signing registry is implemented. npm requires its own valid version string; future transport mapping and publication infrastructure are deliberately not chosen here.
