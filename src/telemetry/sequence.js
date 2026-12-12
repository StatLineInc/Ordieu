export const ACTIONS = Object.freeze(['created','closed','reopened','reasonUpdated']);
export function eventAction(entry) {
    return entry.type === 'statusUpdated' ? (entry.status === 'closed' ? 'closed' : 'reopened') : entry.type;
}
export function nextSequence(db, key) {
    const old = db.prepare('SELECT value FROM ordieu_global_counters WHERE name=?').get(key)?.value;
    if (!Number.isSafeInteger(old) || old >= Number.MAX_SAFE_INTEGER) throw new RangeError(`Sequence exhausted: ${key}`);
    db.prepare('UPDATE ordieu_global_counters SET value=? WHERE name=?').run(old+1,key);
    return old+1;
}
