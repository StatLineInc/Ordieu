import { seal, verifySeal, legacyCaseId } from "./integrity.js";
import { caseReference, validCaseId, normalizeIdentity } from "./identity.js";
import { ValidationError } from "./errors.js";
import { statuses } from "./statuses.js";
import { validText, validTimestamp, validStoredActor } from "./audit.js";

const validStatus = value => Object.values(statuses).includes(value);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function requireValid(condition, message) {
    if (!condition) throw new ValidationError(`Invalid case snapshot: ${message}`);
}

/** Validate and migrate v1 snapshots; replay history, returning independent copies. */
export function validateSnapshot(snapshot) {
    requireValid(isObject(snapshot) && [1, 2, 3].includes(snapshot.version), "unsupported format version");
    const { version, currentCase, cases, history } = snapshot;
    requireValid(Number.isSafeInteger(currentCase) && currentCase >= 0, "invalid case counter");
    requireValid(Array.isArray(cases) && Array.isArray(history), "cases and history must be arrays");
    requireValid(cases.length === currentCase && history.length === cases.length, "inconsistent record counts");
    const ids = new Set();

    const byNumber = new Map();
    const normalizedCases = Array.from(cases, (record, index) => {
        requireValid(isObject(record) && Number.isSafeInteger(record.caseNumber) && record.caseNumber > 0 &&
            record.caseNumber <= currentCase && !byNumber.has(record.caseNumber) &&
            (version !== 1 || record.caseNumber === index + 1) &&
            validText(record.username) && validText(record.reason) && validStatus(record.status),
            `invalid or duplicate case at index ${index}`);
        const { username, reason, caseNumber, status } = record;
        const copy = { username, reason, caseNumber, status };
        if (version === 3) {
            requireValid(validCaseId(record.caseId) && !ids.has(record.caseId) && record.reference === caseReference(caseNumber) &&
                Object.hasOwn(record, "guildId") && Object.hasOwn(record, "subjectUserIds") && Object.hasOwn(record, "assignedModeratorIds"), "invalid or duplicate case identity");
            ids.add(record.caseId);
            Object.assign(copy, { caseId: record.caseId, reference: record.reference }, normalizeIdentity(record));
        }
        byNumber.set(caseNumber, copy);
        return copy;
    }).sort((a, b) => a.caseNumber - b.caseNumber);

    const seen = new Set();
    const normalizedHistory = Array.from(history, pair => {
        requireValid(Array.isArray(pair) && pair.length === 2, "invalid history pair");
        const [number, entries] = pair;
        requireValid(byNumber.has(number) && !seen.has(number), "unknown or duplicate history case number");
        seen.add(number);
        requireValid(Array.isArray(entries) && entries.length > 0, `missing history for case ${number}`);
        const record = byNumber.get(number);
        let reason, status, previousTimestamp;
        const normalizedEntries = Array.from(entries, (entry, index) => {
            requireValid(isObject(entry) && validTimestamp(entry.timestamp), `invalid history timestamp for case ${number}`);
            const { type, timestamp } = entry;
            requireValid(index === 0 || Date.parse(timestamp) >= Date.parse(previousTimestamp),
                `reversed history timestamp for case ${number}`);
            const metadata = { sequence: index + 1, timestamp, actorId: null, actorType: "imported" };
            if (version >= 2) {
                requireValid(entry.sequence === index + 1 && validStoredActor(entry), `invalid sequence or actor for case ${number}`);
                metadata.actorId = entry.actorId;
                metadata.actorType = entry.actorType;
                if (Object.hasOwn(entry, "observedTimestamp")) {
                    requireValid(index > 0 && validTimestamp(entry.observedTimestamp) && timestamp === previousTimestamp &&
                        Date.parse(entry.observedTimestamp) < Date.parse(timestamp), `invalid clock correction for case ${number}`);
                    metadata.observedTimestamp = entry.observedTimestamp;
                }
            }
            previousTimestamp = timestamp;
            if (index === 0) {
                requireValid(type === "created" && entry.username === record.username && validText(entry.reason) &&
                    entry.status === statuses.open, `invalid creation for case ${number}`);
                reason = entry.reason;
                status = entry.status;
                return { type, ...metadata, username: entry.username, reason, status };
            }
            if (type === "statusUpdated") {
                requireValid(entry.previousStatus === status && validStatus(entry.status) && entry.status !== status,
                    `invalid status history for case ${number}`);
                const previousStatus = status;
                status = entry.status;
                return { type, ...metadata, previousStatus, status };
            }
            requireValid(type === "reasonUpdated" && entry.previousReason === reason && validText(entry.reason) &&
                entry.reason !== reason, `invalid reason history for case ${number}`);
            const previousReason = reason;
            reason = entry.reason;
            return { type, ...metadata, previousReason, reason };
        });
        if (version < 3) {
            const caseId = legacyCaseId(number, normalizedEntries[0]);
            requireValid(!ids.has(caseId), "duplicate migrated case ID");
            ids.add(caseId);
            Object.assign(record, { caseId, reference: caseReference(number) }, normalizeIdentity());
        }
        requireValid(record.status === status && record.reason === reason, `history does not match case ${number}`);
        return [number, normalizedEntries];
    }).sort((a, b) => a[0] - b[0]);
    const normalized = { version: 3, currentCase, cases: normalizedCases, history: normalizedHistory };
    if (version === 3) verifySeal(snapshot, normalized);
    return seal(normalized);
}
