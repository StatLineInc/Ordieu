import { randomInt } from 'node:crypto';
export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const CHARACTERS = ALPHABET + '0123456789';
export const TOKEN_CAPACITY = Object.freeze({ 3: 45630, 4: 1561950 });
export function isValidToken(token, length) {
    if (typeof token !== 'string' || ![3,4].includes(token.length) || (length !== undefined && token.length !== length) || /[^A-Z0-9]/.test(token)) return false;
    return (token.match(/[0-9]/g) || []).length <= 2 && [...token].every(c => token.split(c).length <= 3);
}
export function validateToken(token, { length, reserved = ['ORD'], assigned = [] } = {}) {
    const structural = isValidToken(token, length);
    return { structural, reserved: reserved.includes(token), assigned: assigned.includes(token), valid: structural && !reserved.includes(token) && !assigned.includes(token) };
}
function* combinations(source, length, ordered, prefix = '', start = 0, used = new Set()) {
    if (prefix.length === length) { if (isValidToken(prefix, length)) yield prefix; return; }
    const seen = new Set();
    for (let i = ordered ? start : 0; i < source.length; i++) {
        const c = source[i];
        if (seen.has(c) || (!ordered && used.has(i)) || prefix.split(c).length > 2 || (/\d/.test(c) && (prefix.match(/\d/g)||[]).length >= 2)) continue;
        seen.add(c); used.add(i);
        yield* combinations(source,length,ordered,prefix+c,i+1,used);
        used.delete(i);
    }
}
export function* tokenSpace(length, alphabet = CHARACTERS, prefix = '') {
    if (prefix.length === length) { if (isValidToken(prefix,length)) yield prefix; return; }
    for (const c of alphabet) if (prefix.split(c).length <= 2 && (!/\d/.test(c) || (prefix.match(/\d/g)||[]).length < 2)) yield* tokenSpace(length,alphabet,prefix+c);
}
function randomAvailable(length, alphabet, unavailable) {
    for (let i=0;i<128;i++) {
        const t = Array.from({length},()=>alphabet[randomInt(alphabet.length)]).join('');
        if (isValidToken(t,length) && !unavailable.has(t)) return t;
    }
    // Exhaustive fallback guarantees no false exhaustion even for almost full pools.
    let selected, count=0;
    for (const t of tokenSpace(length,alphabet)) if (!unavailable.has(t) && randomInt(++count) === 0) selected=t;
    return selected;
}
export function allocateToken({ name, requestedToken, length = 3, unavailable = [] }) {
    if (![3,4].includes(length)) throw new RangeError('Invalid token length');
    const blocked = new Set(['ORD',...unavailable]);
    if (isValidToken(requestedToken,length) && !blocked.has(requestedToken)) return { token:requestedToken, strategy:'requested' };
    const source = name.normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g,'');
    for (const [ordered,strategy] of [[true,'ordered-name'],[false,'unordered-name']]) {
        for (const token of combinations(source,length,ordered)) if (!blocked.has(token)) return {token,strategy};
    }
    for (const [alphabet,strategy] of [[ALPHABET,'random-alphabetic'],[CHARACTERS,'random-alphanumeric']]) {
        const token = randomAvailable(length,alphabet,blocked); if (token) return {token,strategy};
    }
    throw new RangeError('Token namespace exhausted');
}
