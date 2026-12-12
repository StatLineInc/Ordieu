import { test } from "node:test";
import assert from "node:assert/strict";

import { CaseManager } from "../src/cases/caseManager.js";
import { statuses } from "../src/cases/statuses.js";

test("creates numbered open cases and keeps managers independent", () => {
    const caseManager = new CaseManager();
    const otherManager = new CaseManager();

    assert.deepEqual(caseManager.getCaseStatistics(), { open: 0, closed: 0, total: 0 });
    assert.deepEqual(caseManager.getCases(), []);
    assert.deepEqual(caseManager.getCaseNumbers(), []);
    assert.equal(caseManager.getCase(1), undefined);

    const created = caseManager.createCase("amillo", "Spam");
    assert.match(created.caseId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(created, {
        caseId: created.caseId, reference: "ORD-CASE-0001", guildId: null, subjectUserIds: [], assignedModeratorIds: [],
        username: "amillo",
        reason: "Spam",
        caseNumber: 1,
        status: statuses.open
    });

    assert.equal(caseManager.createCase("user2", "Spam").caseNumber, 2);
    assert.deepEqual(caseManager.getCaseNumbers(), [1, 2]);
    assert.equal(otherManager.getCase(1), undefined);
    assert.equal(otherManager.createCase("user3", "Spam").caseNumber, 1);
    assert.equal(otherManager.getCases().length, 1);
    assert.equal(caseManager.getCase(1).username, "amillo");
    assert.equal(Object.isFrozen(statuses), true);
});

test("rejects invalid creation without consuming case numbers", () => {
    const caseManager = new CaseManager();

    for (const value of [undefined, null, 1, "", "  "]) {
        assert.throws(() => caseManager.createCase(value, "Spam"), TypeError);
        assert.throws(() => caseManager.createCase("amillo", value), TypeError);
    }

    assert.equal(caseManager.createCase("amillo", "Spam").caseNumber, 1);
    assert.equal(caseManager.getCase("1"), undefined);
});

test("closes and reopens cases and rejects invalid or redundant status updates", () => {
    const caseManager = new CaseManager();

    caseManager.createCase("amillo", "Spam");

    assert.equal(caseManager.closeCase(2), false);
    assert.equal(caseManager.reopenCase(2), false);
    assert.equal(caseManager.reopenCase(1), false);
    assert.equal(caseManager.updateCaseStatus(1, "invalid"), false);
    assert.equal(caseManager.updateCaseStatus("1", statuses.closed), false);
    assert.equal(caseManager.getCase(1).status, statuses.open);
    assert.equal(caseManager.closeCase(1), true);
    assert.equal(caseManager.getCase(1).status, statuses.closed);
    assert.equal(caseManager.closeCase(1), false);
    assert.equal(caseManager.reopenCase(1), true);
    assert.equal(caseManager.getCase(1).status, statuses.open);
    assert.equal(caseManager.updateCaseStatus(1, statuses.closed), true);
});

test("filters by status, username and reason and reports statistics", () => {
    const caseManager = new CaseManager();

    caseManager.createCase("amillo", "Spam");
    caseManager.createCase("amillo", "Harassment");
    caseManager.createCase("user2", "Rule violation");
    caseManager.createCase("user3", "Spam");

    caseManager.closeCase(2);
    caseManager.closeCase(4);

    assert.deepEqual(caseManager.getCasesByStatus(statuses.open).map(c => c.caseNumber), [1, 3]);
    assert.deepEqual(caseManager.getCasesByStatus(statuses.closed).map(c => c.caseNumber), [2, 4]);
    assert.deepEqual(caseManager.getCasesByUsername("amillo").map(c => c.caseNumber), [1, 2]);
    assert.deepEqual(caseManager.getCasesByReason("Spam").map(c => c.caseNumber), [1, 4]);
    assert.deepEqual(caseManager.getCasesByStatus("invalid"), []);
    assert.deepEqual(caseManager.getCasesByUsername("missing"), []);
    assert.deepEqual(caseManager.getCasesByReason("missing"), []);
    assert.deepEqual(caseManager.getCases().map(c => c.caseNumber), [1, 2, 3, 4]);
    assert.deepEqual(caseManager.getCaseStatistics(), { open: 2, closed: 2, total: 4 });

    caseManager.reopenCase(4);

    assert.deepEqual(caseManager.getCaseStatistics(), { open: 3, closed: 1, total: 4 });
});

test("updates reasons and records only successful changes in order", () => {
    const caseManager = new CaseManager();

    caseManager.createCase("amillo", "Spam");

    assert.equal(caseManager.getCaseHistory(2), undefined);
    assert.equal(caseManager.updateCaseReason(2, "Harassment"), false);
    assert.equal(caseManager.updateCaseReason(1, "Spam"), false);
    assert.equal(caseManager.updateCaseReason(1, " "), false);
    assert.equal(caseManager.updateCaseReason(1, null), false);
    assert.equal(caseManager.closeCase(1), true);
    assert.equal(caseManager.closeCase(1), false);
    assert.equal(caseManager.updateCaseStatus(1, "invalid"), false);
    assert.equal(caseManager.updateCaseReason(1, "Repeated spam"), true);
    assert.equal(caseManager.reopenCase(1), true);
    assert.equal(caseManager.getCase(1).reason, "Repeated spam");
    assert.deepEqual(caseManager.getCasesByReason("Spam"), []);
    assert.equal(caseManager.getCasesByReason("Repeated spam").length, 1);

    const history = caseManager.getCaseHistory(1);

    for (const entry of history) {
        assert.equal(new Date(entry.timestamp).toISOString(), entry.timestamp);
    }

    assert.deepEqual(history.map(e => e.sequence), [1, 2, 3, 4]);
    assert.ok(history.every(e => e.actorId === null && e.actorType === "unknown"));
    assert.deepEqual(history.map(({ timestamp, sequence, actorId, actorType, ...entry }) => entry), [
        { type: "created", username: "amillo", reason: "Spam", status: statuses.open },
        { type: "statusUpdated", previousStatus: statuses.open, status: statuses.closed },
        { type: "reasonUpdated", previousReason: "Spam", reason: "Repeated spam" },
        { type: "statusUpdated", previousStatus: statuses.closed, status: statuses.open }
    ]);
});

test("returned cases and history cannot modify manager state", () => {
    const caseManager = new CaseManager();
    const newCase = caseManager.createCase("amillo", "Spam");

    newCase.status = statuses.closed;
    newCase.reason = "Changed";

    const results = [
        caseManager.getCase(1),
        caseManager.getCases()[0],
        caseManager.getCasesByStatus(statuses.open)[0],
        caseManager.getCasesByUsername("amillo")[0],
        caseManager.getCasesByReason("Spam")[0]
    ];

    for (const result of results) {
        result.username = "changed";
        result.caseNumber = 99;
    }

    const history = caseManager.getCaseHistory(1);

    history[0].status = statuses.closed;
    history.pop();
    caseManager.getCases().pop();
    caseManager.getCaseNumbers().pop();

    assert.deepEqual(caseManager.getCase(1), {
        caseId: newCase.caseId, reference: "ORD-CASE-0001", guildId: null, subjectUserIds: [], assignedModeratorIds: [],
        username: "amillo",
        reason: "Spam",
        caseNumber: 1,
        status: statuses.open
    });
    assert.equal(caseManager.getCaseHistory(1).length, 1);
    assert.equal(caseManager.getCaseHistory(1)[0].status, statuses.open);
    assert.deepEqual(caseManager.getCaseNumbers(), [1]);
});
