import { CaseManager } from "../cases/caseManager.js";
import { StorageError, StorageConflictError } from "../cases/errors.js";
import { normalizeKey, signSnapshot, verifyStoredSnapshot } from "../cases/integrity.js";
import { validateSnapshot } from "../cases/snapshot.js";

// Serialize calls to the same store in this process. Backend CAS handles other processes.
const queues = new Map();
const revisions = new WeakMap();

function enqueue(key, operation) {
    const next = (queues.get(key) ?? Promise.resolve()).then(operation);
    const tail = next.catch(() => {});
    queues.set(key, tail);
    tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
    return next;
}

/** Shared load/save contract. Subclasses implement atomic revision comparison and commit. */
export class SnapshotStorage {
    #key;
    #auditKey;
    #allowLegacyUnsigned;
    constructor(key, { auditKey, allowLegacyUnsigned = false } = {}) {
        this.#key = key;
        this.#auditKey = normalizeKey(auditKey);
        this.#allowLegacyUnsigned = allowLegacyUnsigned === true;
    }

    _verifySnapshot(raw) {
        const normalized = validateSnapshot(raw);
        verifyStoredSnapshot(raw, normalized, this.#auditKey, this.#allowLegacyUnsigned);
        return normalized;
    }

    #revision(manager) { return revisions.get(manager)?.get(this.#key) ?? null; }
    #remember(manager, revision) {
        if (!revisions.has(manager)) revisions.set(manager, new Map());
        revisions.get(manager).set(this.#key, revision);
    }

    async load(options) {
        return enqueue(this.#key, async () => {
            try {
                const { snapshot, revision } = await this._read();
                const settings = { ...options, deferEvents: true };
                delete settings.auditKey;
                delete settings.allowLegacyUnsigned;
                const manager = revision === null ? new CaseManager(settings) : CaseManager.fromSnapshot(this._verifySnapshot(snapshot), settings);
                this.#remember(manager, revision);
                return manager;
            } catch (error) {
                if (error instanceof StorageError) throw error;
                throw new StorageError(`Cannot load ${this.#key}`, { cause: error });
            }
        });
    }

    async save(manager) {
        let snapshot, events;
        try {
            snapshot = signSnapshot(validateSnapshot(manager.toSnapshot()), this.#auditKey);
            events = manager._captureEvents();
        }
        catch (error) { throw new StorageError("Cannot capture case snapshot", { cause: error }); }
        return enqueue(this.#key, async () => {
            try {
                const revision = await this._commit(snapshot, this.#revision(manager));
                this.#remember(manager, revision);
                manager._commitEvents(events);
            } catch (error) {
                if (error instanceof StorageError) throw error;
                throw new StorageError(`Cannot save ${this.#key}`, { cause: error });
            }
        });
    }

    /** @protected */
    _read() { throw new Error("Storage backend must implement _read"); }
    /** @protected */
    _commit() { throw new Error("Storage backend must implement _commit"); }

    /** @protected */
    _assertRevision(expected, actual) {
        if (expected !== actual) throw new StorageConflictError();
    }
}
