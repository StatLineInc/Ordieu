import { mkdir, readFile, rename, rm, rmdir, open } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { assertAppendOnly } from "./appendOnly.js";
import { SnapshotStorage } from "./snapshotStorage.js";

const digest = contents => createHash("sha256").update(contents).digest("hex");

/** JSON snapshot backend with a cooperative cross-process lock and revision CAS. */
export class CaseStorage extends SnapshotStorage {
    #filePath;
    #lockTimeout;

    constructor(filePath, { lockTimeout = 5000, ...options } = {}) {
        const path = resolve(filePath);
        super(`json:${path}`, options);
        if (!Number.isFinite(lockTimeout) || lockTimeout < 0) throw new TypeError("Invalid lock timeout");
        this.#filePath = path;
        this.#lockTimeout = lockTimeout;
    }

    async #readContents() {
        try { return await readFile(this.#filePath, "utf8"); }
        catch (error) { if (error.code === "ENOENT") return null; throw error; }
    }

    async _read() {
        const contents = await this.#readContents();
        if (contents !== null && !contents.trim()) throw new SyntaxError("Empty JSON file is not a valid Ordieu store");
        return contents === null ? { snapshot: null, revision: null } :
            { snapshot: JSON.parse(contents), revision: digest(contents) };
    }

    async #acquire(lock) {
        const deadline = performance.now() + this.#lockTimeout;
        for (;;) {
            try { await mkdir(lock, { mode: 0o700 }); return; }
            catch (error) {
                if (error.code !== "EEXIST") throw error;
                if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${lock}; verify no writer is active before removing a stale lock`);
                await delay(Math.min(25, Math.max(1, deadline - performance.now())));
            }
        }
    }

    async _commit(snapshot, expectedRevision) {
        const lock = `${this.#filePath}.lock`;
        const temporary = `${this.#filePath}.${randomUUID()}.tmp`;
        await mkdir(dirname(this.#filePath), { recursive: true });
        await this.#acquire(lock);
        try {
            const previous = await this.#readContents();
            this._assertRevision(expectedRevision, previous === null ? null : digest(previous));
            if (previous !== null) assertAppendOnly(this._verifySnapshot(JSON.parse(previous)), snapshot);
            // A fresh revision makes even identical state saves distinguishable.
            const contents = JSON.stringify({ ...snapshot, revision: randomUUID() }, null, 2) + "\n";
            const handle = await open(temporary, "wx", 0o600);
            try { await handle.writeFile(contents); await handle.sync(); }
            finally { await handle.close(); }
            await rename(temporary, this.#filePath);
            return digest(contents);
        } finally {
            await rm(temporary, { force: true }).catch(() => {});
            // Never steal a lock from a possibly active process. Failed cleanup needs operator attention.
            await rmdir(lock).catch(() => process.emitWarning(`Cannot remove Ordieu lock ${lock}`, { code: "ORDIEU_LOCK_CLEANUP" }));
        }
    }
}
