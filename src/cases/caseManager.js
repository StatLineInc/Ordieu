import { randomUUID } from "node:crypto";
import { seal, normalizeKey, verifyStoredSnapshot } from "./integrity.js";
import { caseReference, normalizeIdentity } from "./identity.js";
import { EventEmitter } from "node:events";
import { CaseNotFoundError, InvalidStatusError, ValidationError } from "./errors.js";
import { validateSnapshot } from "./snapshot.js";
import { statuses } from "./statuses.js";
import { normalizeActor } from "./audit.js";

/** @typedef {import("../types/case.js").Case} Case */
/** @typedef {import("../types/case.js").CaseStatus} CaseStatus */
/** @typedef {import("../types/case.js").CaseHistoryEntry} CaseHistoryEntry */

export class CaseManager extends EventEmitter {
    /** @type {Map<number, Case>} */
    #cases = new Map();

    #currentCase = 0;
    #strict;
    #requireActor;
    #defaultActor;
    #clock;
    #deferEvents;
    #pendingEvents = new Set();

    /** @param {import("../types/case.js").ManagerOptions} [options] */
    constructor({ strict = false, requireActor = false, actor, clock = () => new Date(), deferEvents = false } = {}) {
        super();
        this.#strict = strict;
        this.#deferEvents = deferEvents;
        this.#requireActor = requireActor;
        this.#defaultActor = actor === undefined ? undefined : normalizeActor(actor);
        if (typeof clock !== "function") throw new ValidationError("clock must be a function");
        this.#clock = clock;
    }

    /** @type {Map<number, CaseHistoryEntry[]>} */
    #caseHistory = new Map();

    /**
     * @param {string} username
     * @param {string} reason
     * @param {import("../types/case.js").Actor} [actor]
     * @param {import("../types/case.js").CaseIdentity} [identity]
     * @returns {Case}
     */
    createCase(username, reason, actor, identity) {
        if (!this.#isValidText(username) || !this.#isValidText(reason)) {
            throw new ValidationError("A username and reason are required");
        }

        if (this.#currentCase >= Number.MAX_SAFE_INTEGER) {
            throw new ValidationError("Case number limit reached");
        }
        const identifiers = normalizeIdentity(identity);
        const entry = this.#auditEntry(undefined, actor);
        this.#currentCase++;

        const newCase = {
            username,
            reason,
            caseNumber: this.#currentCase,
            status: statuses.open,
            caseId: randomUUID(),
            reference: caseReference(this.#currentCase),
            ...identifiers
        };

        this.#cases.set(newCase.caseNumber, newCase);

        this.#caseHistory.set(
            newCase.caseNumber,
            [
                {
                    type: "created",
                    ...entry,
                    username,
                    reason,
                    status: newCase.status
                }
            ]
        );

        const result = structuredClone(newCase);
        this.#publish("caseCreated", newCase);
        return result;
    }

    /**
     * @param {number} caseNumber
     * @returns {Case | undefined}
     */
    getCase(caseNumber) {
        const foundCase = this.#getCase(caseNumber);

        if (!foundCase) {
            return undefined;
        }

        return structuredClone(foundCase);
    }

    /** @returns {Case[]} */
    getCases() {
        return Array.from(this.#cases.values(), c => structuredClone(c));
    }

    /**
     * @param {number} caseNumber
     * @param {CaseStatus} status
     * @param {import("../types/case.js").Actor} [actor]
     * @returns {boolean}
     */
    updateCaseStatus(caseNumber, status, actor) {
        const caseToUpdate = this.#getCase(caseNumber);

        if (!caseToUpdate) {
            if (this.#strict) throw new CaseNotFoundError(caseNumber);
            return false;
        }

        if (!Object.values(statuses).includes(status)) {
            if (this.#strict) throw new InvalidStatusError(status);
            return false;
        }

        if (caseToUpdate.status === status) {
            return false;
        }

        const entry = this.#auditEntry(caseNumber, actor);
        const previousStatus = caseToUpdate.status;

        caseToUpdate.status = status;

        this.#caseHistory.get(caseNumber).push(
            {
                type: "statusUpdated",
                ...entry,
                previousStatus,
                status
            }
        );

        this.#publish(status === statuses.closed ? "caseClosed" : "caseReopened", caseToUpdate);
        return true;
    }

    /**
     * @param {number} caseNumber
     * @param {import("../types/case.js").Actor} [actor]
     * @returns {boolean}
     */
    closeCase(caseNumber, actor) {
        return this.updateCaseStatus(caseNumber, statuses.closed, actor);
    }

    /**
     * @param {number} caseNumber
     * @param {import("../types/case.js").Actor} [actor]
     * @returns {boolean}
     */
    reopenCase(caseNumber, actor) {
        return this.updateCaseStatus(caseNumber, statuses.open, actor);
    }

    /**
     * @param {number} caseNumber
     * @param {string} reason
     * @param {import("../types/case.js").Actor} [actor]
     * @returns {boolean}
     */
    updateCaseReason(caseNumber, reason, actor) {
        const caseToUpdate = this.#getCase(caseNumber);

        if (!caseToUpdate) {
            if (this.#strict) throw new CaseNotFoundError(caseNumber);
            return false;
        }

        if (!this.#isValidText(reason)) {
            if (this.#strict) throw new ValidationError("A reason is required");
            return false;
        }

        if (caseToUpdate.reason === reason) {
            return false;
        }

        const entry = this.#auditEntry(caseNumber, actor);
        const previousReason = caseToUpdate.reason;

        caseToUpdate.reason = reason;

        this.#caseHistory.get(caseNumber).push(
            {
                type: "reasonUpdated",
                ...entry,
                previousReason,
                reason
            }
        );

        this.#publish("caseReasonUpdated", caseToUpdate);
        return true;
    }

    /**
     * @param {CaseStatus} status
     * @returns {Case[]}
     */
    getCasesByStatus(status) {
        return this.#filter(c => c.status === status);
    }

    /**
     * @param {string} username
     * @returns {Case[]}
     */
    getCasesByUsername(username) {
        return this.#filter(c => c.username === username);
    }

    /**
     * @param {string} reason
     * @returns {Case[]}
     */
    getCasesByReason(reason) {
        return this.#filter(c => c.reason === reason);
    }

    getCaseById(caseId) { return this.#filter(c => c.caseId === caseId)[0]; }
    getCasesBySubject(userId, guildId) { return this.#filter(c => c.subjectUserIds.includes(userId) && (guildId === undefined || c.guildId === guildId)); }
    getCasesByGuild(guildId) { return this.#filter(c => c.guildId === guildId); }

    /** @returns {number[]} */
    getCaseNumbers() {
        return [...this.#cases.keys()];
    }

    /** @returns {string[]} */
    getUniqueUsernames() {
        const names = new Set();
        for (const c of this.#cases.values()) names.add(c.username);
        return [...names];
    }

    /** @returns {import("../types/case.js").CaseSnapshot} */
    toSnapshot() {
        return seal({
            version: 3,
            currentCase: this.#currentCase,
            cases: this.getCases(),
            history: [...this.#caseHistory].map(([number, entries]) =>
                [number, entries.map(entry => ({ ...entry }))])
        });
    }

    /**
     * Restore a new manager without emitting historical events.
     * @param {unknown} snapshot
     * @param {import("../types/case.js").ManagerOptions} [options]
     * @returns {CaseManager}
     */
    static fromSnapshot(snapshot, options) {
        const validated = validateSnapshot(snapshot);
        verifyStoredSnapshot(snapshot, validated, normalizeKey(options?.auditKey), options?.allowLegacyUnsigned === true);
        const manager = new CaseManager(options);
        manager.#cases = new Map(validated.cases.map(c => [c.caseNumber, c]));
        manager.#currentCase = validated.currentCase;
        manager.#caseHistory = new Map(validated.history);
        return manager;
    }

    getCaseStatistics() {
        let open = 0;
        for (const c of this.#cases.values()) if (c.status === statuses.open) open++;
        return { open, closed: this.#cases.size - open, total: this.#cases.size };
    }

    /**
     * @param {number} caseNumber
     * @returns {CaseHistoryEntry[] | undefined}
     */
    getCaseHistory(caseNumber) {
        const history = this.#caseHistory.get(caseNumber);

        if (!history) {
            return undefined;
        }

        return history.map(entry => ({ ...entry }));
    }

    /** Publish immutable copies after the case and its history are updated. */
    #publish(event, record) {
        const history = this.#caseHistory.get(record.caseNumber);
        const payload = Object.freeze({
            case: Object.freeze({ ...record, subjectUserIds: Object.freeze([...record.subjectUserIds]), assignedModeratorIds: Object.freeze([...record.assignedModeratorIds]) }),
            entry: Object.freeze({ ...history.at(-1) })
        });
        if (this.#deferEvents) this.#pendingEvents.add({ event, payload });
        else this.#dispatch(event, payload);
    }

    /** Internal storage hooks: capture and acknowledge only events belonging to the committed snapshot. */
    _captureEvents() { return [...this.#pendingEvents]; }
    _commitEvents(events) {
        for (const item of events) if (this.#pendingEvents.delete(item)) this.#dispatch(item.event, item.payload);
    }

    #dispatch(event, payload) {
        // rawListeners preserves EventEmitter once wrappers and registration order.
        for (const listener of this.rawListeners(event)) {
            try {
                Promise.resolve(listener.call(this, payload)).catch(error => this.#listenerFailed(event, error, payload));
            } catch (error) {
                this.#listenerFailed(event, error, payload);
            }
        }
    }

    #listenerFailed(event, error, payload) {
        const report = Object.freeze({ event, error, payload });
        const listeners = this.rawListeners("listenerError");
        const warn = () => process.emitWarning(`Ordieu listener failed during ${event}`, { code: "ORDIEU_LISTENER_ERROR" });
        if (!listeners.length) warn();
        for (const listener of listeners) {
            try {
                Promise.resolve(listener.call(this, report)).catch(warn);
            } catch { warn(); }
        }
    }

    #auditEntry(caseNumber, actor) {
        const identity = normalizeActor(actor === undefined ? this.#defaultActor : actor, this.#requireActor);
        const previous = this.#caseHistory.get(caseNumber)?.at(-1);
        const now = this.#clock();
        if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw new ValidationError("Invalid clock value");
        const observed = now.toISOString();
        const sequence = (previous?.sequence ?? 0) + 1;
        if (!Number.isSafeInteger(sequence)) throw new ValidationError("Event sequence limit reached");
        // Use a nondecreasing recorded timestamp, preserving the observed clock on rollback.
        const timestamp = previous && now.getTime() < Date.parse(previous.timestamp) ? previous.timestamp : observed;
        return { sequence, timestamp, ...identity, ...(timestamp !== observed ? { observedTimestamp: observed } : {}) };
    }

    #filter(predicate) {
        const matches = [];
        for (const record of this.#cases.values()) if (predicate(record)) matches.push(structuredClone(record));
        return matches;
    }

    /** @param {number} caseNumber */
    #getCase(caseNumber) {
        return this.#cases.get(caseNumber);
    }

    /** @param {unknown} value */
    #isValidText(value) {
        return typeof value === "string" && value.trim().length > 0;
    }
}
