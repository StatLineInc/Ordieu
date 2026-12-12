import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { ValidationError } from './errors.js';

// Canonical JSON for the supported JSON data model, independent of object key order.
function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
    return JSON.stringify(value);
}
const hash = value => createHash('sha256').update(canonical(value)).digest('hex');
function matches(a, b) {
    return typeof a === 'string' && /^[0-9a-f]{64}$/.test(a) && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
export function seal(snapshot) {
    return { ...snapshot, integrity: hash(snapshot) };
}
export function verifySeal(snapshot, normalized) {
    if (!matches(snapshot.integrity, hash(normalized))) throw new ValidationError('Invalid snapshot integrity digest');
}
export function normalizeKey(key) {
    if (key === undefined) return undefined;
    if (typeof key !== 'string' && !(key instanceof Uint8Array)) throw new TypeError('auditKey must be a string or bytes');
    const copy = Buffer.from(key);
    if (copy.length < 32) throw new TypeError('auditKey must contain at least 32 bytes');
    return copy;
}
const mac = (snapshot, key) => createHmac('sha256', key).update('ordieu-snapshot-v3\0').update(canonical(snapshot)).digest('hex');
export function signSnapshot(snapshot, key) {
    return key ? { ...snapshot, auditMac: mac(snapshot, key) } : snapshot;
}
export function verifyStoredSnapshot(raw, normalized, key, allowLegacyUnsigned = false) {
    if (Object.hasOwn(raw, 'auditMac')) {
        if (!key || raw.version !== 3 || !matches(raw.auditMac, mac(normalized, key))) throw new ValidationError('Invalid audit signature or missing audit key');
    } else if (key && !(allowLegacyUnsigned && [1, 2].includes(raw.version))) {
        throw new ValidationError('Unsigned snapshot rejected; a signed snapshot is required');
    }
}
// Legacy records have no original UUID. Derive a repeatable UUID from immutable creation data.
export function legacyCaseId(number, creation) {
    const chars = hash(['ordieu-legacy-case', number, creation.username, creation.reason, creation.timestamp]).slice(0, 32).split('');
    chars[12] = '8'; chars[16] = '8';
    const s = chars.join('');
    return `${s.slice(0,8)}-${s.slice(8,12)}-${s.slice(12,16)}-${s.slice(16,20)}-${s.slice(20)}`;
}
