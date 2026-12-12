import { ValidationError } from "./errors.js";

export const validText = value => typeof value === "string" && value.trim().length > 0;
export const validTimestamp = value => typeof value === "string" &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const knownTypes = ["user", "automation", "system"];

/** Validate and copy a caller-supplied actor (never infer an identity). */
export function normalizeActor(actor, required = false) {
    if (actor === undefined && !required) return { actorId: null, actorType: "unknown" };
    if (!actor || !knownTypes.includes(actor.actorType) || !validText(actor.actorId)) {
        throw new ValidationError("An actor with a non-empty actorId and user, automation or system actorType is required");
    }
    return { actorId: actor.actorId, actorType: actor.actorType };
}

export function validStoredActor(entry) {
    return (knownTypes.includes(entry.actorType) && validText(entry.actorId)) ||
        (["unknown", "imported"].includes(entry.actorType) && entry.actorId === null);
}
