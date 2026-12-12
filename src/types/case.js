/** @typedef {"open" | "closed"} CaseStatus */
/**
 * @typedef {Object} CaseIdentity
 * @property {string|null} [guildId]
 * @property {string[]} [subjectUserIds]
 * @property {string[]} [assignedModeratorIds]
 */
/**
 * @typedef {Object} Case
 * @property {string} username
 * @property {string} reason
 * @property {number} caseNumber
 * @property {CaseStatus} status
 * @property {string} caseId UUID; stable across persistence.
 * @property {string} reference Human-readable reference, unique within a store.
 * @property {string|null} guildId
 * @property {string[]} subjectUserIds
 * @property {string[]} assignedModeratorIds
 */
/**
 * @typedef {Object} Actor
 * @property {string} actorId
 * @property {"user" | "automation" | "system"} actorType
 */
/**
 * @typedef {Object} AuditMetadata
 * @property {number} sequence Sequence within this case, beginning at 1.
 * @property {string} timestamp Nondecreasing recorded UTC timestamp.
 * @property {string} [observedTimestamp] Raw UTC clock reading if the clock moved backward.
 * @property {string | null} actorId
 * @property {"user" | "automation" | "system" | "unknown" | "imported"} actorType
 */
/** @typedef {AuditMetadata & {type: "created", username: string, reason: string, status: CaseStatus}} CaseCreated */
/** @typedef {AuditMetadata & {type: "statusUpdated", previousStatus: CaseStatus, status: CaseStatus}} CaseStatusUpdated */
/** @typedef {AuditMetadata & {type: "reasonUpdated", previousReason: string, reason: string}} CaseReasonUpdated */
/** @typedef {CaseCreated | CaseStatusUpdated | CaseReasonUpdated} CaseHistoryEntry */
/**
 * @typedef {Object} CaseSnapshot
 * @property {3} version
 * @property {number} currentCase Highest number assigned; not the case count.
 * @property {Case[]} cases
 * @property {[number, CaseHistoryEntry[]][]} history
 * @property {string} integrity SHA-256 digest of canonical snapshot content.
 */
/**
 * @typedef {Object} ManagerOptions
 * @property {boolean} [strict]
 * @property {boolean} [requireActor]
 * @property {Actor} [actor] Default actor for mutations without an explicit actor.
 * @property {boolean} [deferEvents] Queue lifecycle events until storage commits.
 * @property {() => Date} [clock] Injectable UTC clock.
 */
export {};
