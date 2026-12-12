/** Bijective base-26 blocks of 10,000; case zero is never allocated. */
export function encodeCaseNumber(number) {
    if (!Number.isSafeInteger(number) || number < 1) throw new RangeError('Invalid case number');
    let block = Math.floor(number / 10000), prefix = '';
    while (block) { block--; prefix = String.fromCharCode(97 + block % 26) + prefix; block = Math.floor(block / 26); }
    return prefix + String(number % 10000).padStart(4, '0');
}
export function caseReference(number) { return `CASE-${encodeCaseNumber(number)}`; }
export function decodeCaseNumber(reference) {
    const match = typeof reference === 'string' && /^(?:CASE-)?([a-z]*)([0-9]{4})$/.exec(reference);
    if (!match || match[0] !== reference) throw new RangeError('Invalid case reference');
    let block = 0n;
    for (const c of match[1]) { block = block * 26n + BigInt(c.charCodeAt(0)-96); if (block > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Invalid case number'); }
    const n = block * 10000n + BigInt(match[2]);
    if (n < 1n || n > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Invalid case number');
    return Number(n);
}
export function qualifiedCaseReference(guild, number) { return `${guild.token}-${caseReference(number)}`; }
