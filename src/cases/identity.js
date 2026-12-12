import { ValidationError } from './errors.js';
import { validText } from './audit.js';
export const validCaseId = id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[48][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
export const caseReference = number => `ORD-CASE-${String(number).padStart(4, '0')}`;
function ids(value, name) {
    if (!Array.isArray(value) || Array.from(value).some(id => !validText(id)) || new Set(value).size !== value.length) throw new ValidationError(`Invalid ${name}`);
    return [...value];
}
export function normalizeIdentity(identity = {}) {
    if (!identity || typeof identity !== 'object' || Array.isArray(identity)) throw new ValidationError('Invalid case identity');
    const { guildId = null, subjectUserIds = [], assignedModeratorIds = [] } = identity;
    if (guildId !== null && !validText(guildId)) throw new ValidationError('Invalid guildId');
    return { guildId, subjectUserIds: ids(subjectUserIds, 'subjectUserIds'), assignedModeratorIds: ids(assignedModeratorIds, 'assignedModeratorIds') };
}
