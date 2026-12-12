import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setImmediate } from "node:timers/promises";
import { CaseManager, CaseStorage, SQLiteStorage, StorageConflictError, StorageError, ValidationError } from "../src/index.js";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const moderator = { actorId: "mod-123", actorType: "user" };
const bot = { actorId: "bot-456", actorType: "automation" };
const v1 = () => ({ version: 1, currentCase: 1,
    cases: [{ caseNumber: 1, username: "old", reason: "Spam", status: "closed" }],
    history: [[1, [
        { type: "created", timestamp: "2026-12-07T00:00:00.000Z", username: "old", reason: "Spam", status: "open" },
        { type: "statusUpdated", timestamp: "2026-12-07T00:01:00.000Z", previousStatus: "open", status: "closed" }
    ]]] });

async function fixture(t) {
    const directory = await mkdtemp(join(tmpdir(), "ordieu-dev3-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

test("dense numbering, sorted restoration, duplicate rejection and non-reuse", () => {
    const manager = new CaseManager();
    for (let i = 0; i < 4; i++) manager.createCase(`user${i}`, "Spam");
    const snapshot = manager.toSnapshot();
    const reordered = structuredClone(snapshot);
    reordered.cases.reverse(); reordered.history.reverse();
    const restored = CaseManager.fromSnapshot(reordered);
    assert.deepEqual(restored.getCaseNumbers(), [1, 2, 3, 4]);
    assert.equal(restored.createCase("next", "Spam").caseNumber, 5);
    assert.equal(restored.closeCase(3), true);
    for (const change of [s => s.cases.push(s.cases[0]), s => s.history.push(s.history[0]),
        s => s.history.pop(), s => { s.cases[0].caseNumber = 0; }, s => { s.cases[0].caseNumber = 10; },
        s => { s.history[0][0] = 2; }, s => { s.cases.splice(1,1); s.history.splice(1,1); },
        s => { s.currentCase = 8; }]) {
        const bad = structuredClone(snapshot); change(bad);
        assert.throws(() => CaseManager.fromSnapshot(bad), ValidationError);
    }
    assert.throws(() => CaseManager.fromSnapshot({ version: 2, currentCase: 12, cases: [], history: [] }), ValidationError);
});

test("attribution required mode validates before mutation and uses explicit or default actors", () => {
    const manager = new CaseManager({ requireActor: true });
    assert.throws(() => manager.createCase("a", "Spam"), ValidationError);
    assert.throws(() => manager.createCase("a", "Spam", { actorId: "", actorType: "user" }), ValidationError);
    assert.equal(manager.createCase("a", "Spam", moderator).caseNumber, 1);
    assert.throws(() => manager.closeCase(1), ValidationError);
    assert.equal(manager.getCase(1).status, "open");
    assert.throws(() => manager.updateCaseReason(1, "New", { actorId: "x", actorType: "imported" }), ValidationError);
    manager.updateCaseReason(1, "New", bot);
    manager.closeCase(1, moderator);
    assert.equal(manager.closeCase(1), false);
    assert.deepEqual(manager.getCaseHistory(1).map(({ actorId, actorType, sequence }) => [actorId, actorType, sequence]),
        [["mod-123", "user", 1], ["bot-456", "automation", 2], ["mod-123", "user", 3]]);
    const actor = { ...moderator };
    const defaulted = new CaseManager({ requireActor: true, actor });
    actor.actorId = "changed";
    defaulted.createCase("a", "Spam");
    assert.equal(defaulted.getCaseHistory(1)[0].actorId, moderator.actorId);
});

test("clock rollback preserves raw observation while recorded time is nondecreasing", () => {
    const times = ["2026-12-07T00:00:00.000Z", "2000-01-01T00:00:00.000Z", "2026-12-07T00:00:00.000Z"];
    const manager = new CaseManager({ clock: () => new Date(times.shift()) });
    manager.createCase("a", "Spam", moderator);
    manager.closeCase(1, moderator);
    manager.reopenCase(1, moderator);
    const snapshot = manager.toSnapshot();
    const entries = snapshot.history[0][1];
    assert.equal(entries[1].timestamp, entries[0].timestamp);
    assert.equal(entries[1].observedTimestamp, "2000-01-01T00:00:00.000Z");
    assert.deepEqual(CaseManager.fromSnapshot(snapshot).toSnapshot(), snapshot);
    for (const change of [e => { e[1].timestamp = "2000-01-01T00:00:00.000Z"; }, e => { e[1].sequence = 1; },
        e => { e[1].actorId = null; }, e => { e[1].actorType = "forged-type"; },
        e => { e[1].observedTimestamp = "2027-01-01T00:00:00.000Z"; }]) {
        const corrupt = structuredClone(snapshot); change(corrupt.history[0][1]);
        assert.throws(() => CaseManager.fromSnapshot(corrupt), ValidationError);
    }
    assert.throws(() => new CaseManager({ clock: () => new Date(NaN) }).createCase("a", "Spam"), ValidationError);
});

test("v1 migration preserves history, marks unknown legacy actors imported, rejects reversed legacy timestamps", () => {
    const original = v1();
    const manager = CaseManager.fromSnapshot(original, { requireActor: true });
    assert.equal(manager.toSnapshot().version, 3);
    assert.deepEqual(manager.getCaseHistory(1).map(e => [e.sequence, e.actorId, e.actorType]), [[1, null, "imported"], [2, null, "imported"]]);
    assert.equal(original.version, 1);
    manager.reopenCase(1, moderator);
    assert.equal(manager.getCaseHistory(1)[2].sequence, 3);
    original.history[0][1][1].timestamp = "2000-01-01T00:00:00.000Z";
    assert.throws(() => CaseManager.fromSnapshot(original), /reversed history timestamp/);
});

test("rejected async listener and once listeners are isolated", async () => {
    const manager = new CaseManager();
    const failure = new Error("async failure");
    const reports = [];
    let later = 0;
    manager.on("listenerError", report => reports.push(report));
    manager.once("caseCreated", async () => { throw failure; });
    manager.on("caseCreated", () => later++);
    manager.createCase("a", "Spam");
    manager.createCase("b", "Spam");
    await setImmediate();
    assert.equal(later, 2);
    assert.equal(reports.length, 1);
    assert.equal(reports[0].error, failure);
    assert.equal(reports[0].payload.case.caseNumber, 1);
});

for (const [name, Backend, ext] of [["JSON", CaseStorage, "json"], ["SQLite", SQLiteStorage, "sqlite"]]) {
    test(`${name}: stale saves rejected across instances; reload and reapply safely`, async t => {
        const path = join(await fixture(t), `cases.${ext}`);
        const a = new Backend(path), b = new Backend(path);
        const managerA = await a.load(), managerB = await b.load();
        managerA.createCase("a", "Spam", moderator);
        managerB.createCase("b", "Spam", moderator);
        await a.save(managerA);
        await assert.rejects(b.save(managerB), StorageConflictError);
        await assert.rejects(b.save(new CaseManager()), StorageConflictError);
        const latest = await b.load();
        assert.deepEqual(latest.getCases().map(c => c.username), ["a"]);
        latest.createCase("b", "Spam", moderator);
        await a.save(latest); // loaded on another instance, same store
        assert.deepEqual((await b.load()).getCases().map(c => c.username), ["a", "b"]);
        await assert.rejects(a.save(managerA), StorageConflictError);
    });

    test(`${name}: queued captures across instances using same manager preserve invocation order`, async t => {
        const path = join(await fixture(t), `cases.${ext}`);
        const a = new Backend(path), b = new Backend(path);
        const manager = await a.load();
        manager.createCase("a", "Spam");
        const one = a.save(manager);
        manager.closeCase(1);
        const two = b.save(manager);
        manager.reopenCase(1);
        await Promise.all([one, two]);
        assert.equal((await b.load()).getCase(1).status, "closed");
        await a.save(manager);
        assert.equal((await a.load()).getCase(1).status, "open");
    });

    test(`${name}: separate processes racing from the same revision produce exactly one winner`, { timeout: 15000 }, async t => {
        const path = join(await fixture(t), `cases.${ext}`);
        const code = `
            import { ${Backend.name} as Backend, StorageConflictError } from './src/index.js';
            const storage = new Backend(process.argv[1]);
            const manager = await storage.load();
            manager.createCase(process.argv[2], 'Spam');
            process.once('message', async () => {
                try { await storage.save(manager); process.send('saved'); }
                catch (e) { if (e instanceof StorageConflictError) process.send('conflict'); else { console.error(e); process.exitCode=1; } }
                finally { process.disconnect(); }
            });
            process.send('ready');`;
        const children = ["a", "b"].map(user => spawn(process.execPath, ["--input-type=module", "-e", code, path, user], { cwd: root, stdio: ["ignore", "ignore", "pipe", "ipc"] }));
        t.after(() => children.forEach(child => { if (child.exitCode === null) child.kill(); }));
        for (const child of children) child.stderr.resume();
        const exit = children.map(child => once(child, "exit"));
        assert.deepEqual(await Promise.all(children.map(child => Promise.race([once(child, "message").then(([m]) => m), once(child, "exit").then(() => "early exit")]))), ["ready", "ready"]);
        const outcomes = children.map(child => Promise.race([once(child, "message").then(([m]) => m), once(child, "exit").then(() => "early exit")]));
        children.forEach(child => child.send("go"));
        assert.deepEqual((await Promise.all(outcomes)).sort(), ["conflict", "saved"]);
        assert.deepEqual(await Promise.all(exit), [[0, null], [0, null]]);
        const persisted = await new Backend(path).load();
        assert.equal(persisted.getCaseStatistics().total, 1);
        assert.equal(persisted.getCase(1).caseNumber, 1);
    });
}

test("JSON lock timeout preserves existing state and recovers after operator removes stale lock", async t => {
    const path = join(await fixture(t), "cases.json");
    const storage = new CaseStorage(path, { lockTimeout: 15 });
    const manager = await storage.load(); manager.createCase("a", "Spam");
    await mkdir(`${path}.lock`);
    await assert.rejects(storage.save(manager), error => error instanceof StorageError && /Timed out/.test(error.cause.message));
    await assert.rejects(readFile(path), { code: "ENOENT" });
    await rm(`${path}.lock`, { recursive: true });
    await storage.save(manager);
    assert.equal((await storage.load()).getCase(1).username, "a");
});

test("legacy JSON loads without rewriting, persists v3 on save, and migrates to SQLite without replacing destination", async t => {
    const dir = await fixture(t);
    const path = join(dir, "legacy.json"), db = join(dir, "data.sqlite");
    const contents = JSON.stringify(v1());
    await writeFile(path, contents);
    const storage = new CaseStorage(path);
    const manager = await storage.load();
    assert.equal(await readFile(path, "utf8"), contents);
    const migrate = () => exec(process.execPath, ["app.js", "--migrate-json", path, "--sqlite", db], {
    cwd: root,
    env: {
        ...process.env,
        FORCE_COLOR: "0"
    }
});
    assert.match((await migrate()).stdout, /Migrated 1 cases/);
    assert.deepEqual((await new SQLiteStorage(db).load()).toSnapshot(), manager.toSnapshot());
    assert.equal(await readFile(path, "utf8"), contents);
    await assert.rejects(migrate(), e => e.code === 1 && /StorageConflictError/.test(e.stderr));
    const report = await exec(process.execPath, ["app.js", "--sqlite", db], { cwd: root, env: { ...process.env, FORCE_COLOR: "0" } });
    assert.match(report.stdout, /total: 1/);
    await storage.save(manager);
    assert.equal(JSON.parse(await readFile(path, "utf8")).version, 3);
    assert.equal((await storage.load()).getCaseHistory(1)[0].actorType, "imported");
});

test("SQLite empty report never seeds sample cases and invalid database is not overwritten", async t => {
    const path = join(await fixture(t), "data.sqlite");
    const report = await exec(process.execPath, ["app.js", "--sqlite", path], { cwd: root });
    assert.match(report.stdout, /total: 0/);
    assert.deepEqual((await new SQLiteStorage(path).load()).getCases(), []);
    const bad = `${path}.bad`;
    await writeFile(bad, "not a database");
    await assert.rejects(new SQLiteStorage(bad).load(), StorageError);
    await assert.rejects(new SQLiteStorage(bad).save(new CaseManager()), StorageError);
    assert.equal(await readFile(bad, "utf8"), "not a database");
});
