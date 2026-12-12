import { isDeepStrictEqual } from 'node:util';
import { StorageError } from '../cases/errors.js';

/** Current cases cannot disappear and their committed history/identity cannot be rewritten. */
export function assertAppendOnly(previous, next) {
    if (next.currentCase < previous.currentCase) throw new StorageError('Committed cases cannot be removed');
    for (let i = 0; i < previous.cases.length; i++) {
        const { reason: oldReason, status: oldStatus, ...oldIdentity } = previous.cases[i];
        const { reason, status, ...identity } = next.cases[i];
        const oldEntries = previous.history[i][1];
        if (!isDeepStrictEqual(oldIdentity, identity) || !isDeepStrictEqual(oldEntries, next.history[i][1].slice(0,oldEntries.length))) {
            throw new StorageError('Committed case identity and history are append-only');
        }
    }
}
