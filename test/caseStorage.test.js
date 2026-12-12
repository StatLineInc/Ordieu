import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, mkdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CaseStorage } from "../src/storage/caseStorage.js";
import { StorageError, ValidationError } from "../src/cases/errors.js";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));

async function fixture(t) {
    const directory = await mkdtemp(join(tmpdir(), "ordieu-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

test("missing file loads empty manager; saving creates directories and restores complete state", async t => {
    const directory = await fixture(t);
    const path = join(directory, "nested", "cases.json");
    const storage = new CaseStorage(path);
    const manager = await storage.load();
    assert.deepEqual(manager.getCases(), []);
    manager.createCase("a", "Spam");
    manager.closeCase(1);
    manager.updateCaseReason(1, "New");
    await storage.save(manager);
    const restored = await new CaseStorage(path).load();
    assert.deepEqual(restored.toSnapshot(), manager.toSnapshot());
    assert.equal(restored.createCase("b", "Spam").caseNumber, 2);
    assert.deepEqual(await readdir(join(directory, "nested")), ["cases.json"]);
});

test("concurrent saves on one storage instance preserve invocation order and capture snapshots immediately", async t => {
    const directory = await fixture(t);
    const storage = new CaseStorage(join(directory, "cases.json"));
    const manager = await storage.load();
    manager.createCase("a", "Spam");
    const first = storage.save(manager);
    manager.closeCase(1);
    const second = storage.save(manager);
    manager.reopenCase(1); // not saved
    await Promise.all([first, second]);
    assert.equal((await storage.load()).getCase(1).status, "closed");
});

test("malformed JSON and invalid snapshots reject without overwriting the file", async t => {
    const directory = await fixture(t);
    const path = join(directory, "cases.json");
    const storage = new CaseStorage(path);
    for (const [contents, Cause] of [["{broken", SyntaxError], ['{"version":99}', ValidationError]]) {
        await writeFile(path, contents);
        await assert.rejects(storage.load(), error => error instanceof StorageError && error.cause instanceof Cause);
        assert.equal(await readFile(path, "utf8"), contents);
    }
});

test("filesystem failures retain causes and a failed save does not block future saves", async t => {
    const directory = await fixture(t);
    const path = join(directory, "cases.json");
    const storage = new CaseStorage(path);
    const manager = await storage.load();
    manager.createCase("a", "Spam");
    await mkdir(path); // a directory cannot be replaced by a file
    await assert.rejects(storage.load(), StorageError);
    await assert.rejects(storage.save(manager), error => error instanceof StorageError && !!error.cause);
    assert.deepEqual(await readdir(directory), ["cases.json"]);
    await rm(path, { recursive: true });
    await storage.save(manager);
    assert.deepEqual((await storage.load()).getCases(), manager.getCases());
});

test("persistent CLI never seeds or writes automatically, restores state, and rejects corrupt data", async t => {
    const directory = await fixture(t);
    const path = join(directory, "cases.json");
    const run = () => exec(process.execPath, ["app.js", "--data", path], { cwd: root, env: { ...process.env, FORCE_COLOR: "0" } });
    assert.match((await run()).stdout, /total: 0/);
    await assert.rejects(readFile(path), { code: "ENOENT" });
    const storage = new CaseStorage(path);
    const manager = await storage.load();
    manager.createCase("extra", "Spam");
    await storage.save(manager);
    const before = await readFile(path, "utf8");
    assert.match((await run()).stdout, /total: 1/);
    assert.equal((await storage.load()).getCases().length, 1);
    assert.equal(await readFile(path, "utf8"), before);
    await writeFile(path, "broken");
    await assert.rejects(run(), error => error.code === 1 && /StorageError/.test(error.stderr));
    assert.equal(await readFile(path, "utf8"), "broken");
});
