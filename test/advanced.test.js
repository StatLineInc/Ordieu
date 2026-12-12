import { test } from "node:test";
import assert from "node:assert/strict";
import { CaseManager } from "../src/cases/caseManager.js";
import { CaseNotFoundError, InvalidStatusError, ValidationError } from "../src/cases/errors.js";

test("Sets return unique usernames in first-seen order without exposing state", () => {
    const manager = new CaseManager();
    assert.deepEqual(manager.getUniqueUsernames(), []);
    for (const name of ["a", "b", "a", "A"]) manager.createCase(name, "Spam");
    const names = manager.getUniqueUsernames();
    assert.deepEqual(names, ["a", "b", "A"]);
    names.push("c");
    assert.deepEqual(manager.getUniqueUsernames(), ["a", "b", "A"]);
});

test("strict mode distinguishes missing cases, invalid statuses and invalid text", () => {
    const manager = new CaseManager({ strict: true });
    assert.throws(() => manager.createCase("", "Spam"), ValidationError);
    manager.createCase("a", "Spam");
    assert.throws(() => manager.closeCase(99), error => error instanceof CaseNotFoundError && error.caseNumber === 99);
    assert.throws(() => manager.updateCaseReason(99, "New"), CaseNotFoundError);
    assert.throws(() => manager.updateCaseStatus(1, "bad"), InvalidStatusError);
    assert.throws(() => manager.updateCaseReason(1, " "), ValidationError);
    assert.equal(manager.reopenCase(1), false);
    assert.equal(manager.updateCaseReason(1, "Spam"), false);
    assert.equal(manager.getCaseHistory(1).length, 1);
});

test("lifecycle events fire after successful mutations, with immutable payloads", () => {
    const manager = new CaseManager();
    const events = [];
    for (const name of ["caseCreated", "caseClosed", "caseReopened", "caseReasonUpdated"]) {
        manager.on(name, payload => {
            assert.deepEqual(payload.case, manager.getCase(payload.case.caseNumber));
            assert.deepEqual(payload.entry, manager.getCaseHistory(payload.case.caseNumber).at(-1));
            assert.ok(Object.isFrozen(payload) && Object.isFrozen(payload.case) && Object.isFrozen(payload.entry));
            events.push([name, payload]);
        });
    }
    manager.createCase("a", "Spam");
    manager.closeCase(1);
    manager.closeCase(1);
    manager.closeCase(9);
    manager.reopenCase(1);
    manager.updateCaseReason(1, "New");
    manager.updateCaseReason(1, "New");
    assert.deepEqual(events.map(([name]) => name), ["caseCreated", "caseClosed", "caseReopened", "caseReasonUpdated"]);
    assert.equal(events[0][1].case.reason, "Spam");
});

test("listener failures are reported without interrupting committed mutation or later listeners", () => {
    const manager = new CaseManager();
    const failure = new Error("listener failed");
    const errors = [];
    const later = [];
    manager.on("listenerError", report => errors.push(report));
    manager.once("caseCreated", () => { throw failure; });
    manager.on("caseCreated", payload => later.push(payload));
    assert.equal(manager.createCase("a", "Spam").caseNumber, 1);
    assert.equal(errors[0].error, failure);
    assert.equal(errors[0].event, "caseCreated");
    assert.equal(later.length, 1);
    assert.equal(manager.listenerCount("caseCreated"), 1);
    assert.equal(manager.getCase(1).username, "a");
    assert.equal(manager.getCaseHistory(1).length, 1);
});

test("snapshot roundtrip restores independent state and does not reuse numbering", () => {
    const manager = new CaseManager();
    manager.createCase("a", "Spam");
    manager.updateCaseReason(1, "New");
    manager.closeCase(1);
    const snapshot = manager.toSnapshot();
    const restored = CaseManager.fromSnapshot(snapshot, { strict: true });
    assert.deepEqual(restored.toSnapshot(), snapshot);
    snapshot.cases[0].reason = "tampered";
    snapshot.history[0][1][0].reason = "tampered";
    assert.equal(restored.getCase(1).reason, "New");
    assert.equal(restored.getCaseHistory(1)[0].reason, "Spam");
    assert.equal(manager.getCaseHistory(1)[0].reason, "Spam");
    assert.equal(restored.createCase("b", "Spam").caseNumber, 2);
    assert.throws(() => restored.closeCase(99), CaseNotFoundError);
    assert.equal(manager.getCases().length, 1);
});

test("snapshot validation rejects corrupt structure and inconsistent history", () => {
    const manager = new CaseManager();
    manager.createCase("a", "Spam");
    manager.createCase("b", "Spam");
    manager.closeCase(1);
    const changes = [
        s => { s.version = 99; },
        s => { s.currentCase = 1; },
        s => { s.cases[0].caseNumber = 2; },
        s => { s.history[1][0] = 1; },
        s => { s.history[0][1][0].timestamp = "bad"; },
        s => { s.history[0][1][1].previousStatus = "closed"; },
        s => { s.cases[0].status = "open"; },
        s => { s.history[0][1][0].type = "reasonUpdated"; },
        s => { delete s.cases[0]; },
        s => { delete s.history[0][1][0]; }
    ];
    for (const change of changes) {
        const snapshot = manager.toSnapshot();
        change(snapshot);
        assert.throws(() => CaseManager.fromSnapshot(snapshot), ValidationError);
    }
    assert.throws(() => CaseManager.fromSnapshot(null), ValidationError);
});
