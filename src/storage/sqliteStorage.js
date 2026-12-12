import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { SnapshotStorage } from './snapshotStorage.js';
import { StorageConflictError, StorageError, ValidationError } from '../cases/errors.js';
import { normalizeKey } from '../cases/integrity.js';

/** SQLite work (including lock waits and JSON encoding) runs outside the main event loop. */
export class SQLiteStorage extends SnapshotStorage {
    #filePath;
    #options;
    constructor(filePath, options = {}) {
        const path = resolve(filePath);
        super(`sqlite:${path}`, options);
        this.#filePath = path;
        this.#options = { auditKey: normalizeKey(options.auditKey), allowLegacyUnsigned: options.allowLegacyUnsigned === true };
    }
    #run(operation, args = {}) {
        return new Promise((resolve, reject) => {
            const worker = new Worker(new URL('./sqliteWorker.js', import.meta.url), {
                workerData: { path: this.#filePath, operation, ...this.#options, ...args },
                execArgv: []
            });
            worker.once('message', ({ result, error }) => {
                if (!error) resolve(result);
                else if (error.name === 'StorageConflictError') reject(new StorageConflictError(error.message));
                else if (error.name === "StorageError") reject(new StorageError(error.message));
                else if (error.name === "ValidationError") reject(new ValidationError(error.message));
                else reject(Object.assign(new Error(error.message), { name: error.name }));
            });
            worker.once('error', reject);
            worker.once('exit', code => reject(new Error(`SQLite worker exited before replying (${code})`)));
        });
    }
    _read() { return this.#run('read'); }
    _commit(snapshot, expectedRevision) { return this.#run('commit', { snapshot, expectedRevision }); }
}
