#!/usr/bin/env node
import { run, runPersistent } from "./src/run.js";
import { CaseManager } from "./src/cases/caseManager.js";
import { SQLiteStorage } from "./src/storage/sqliteStorage.js";
import { readFile, realpath } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

export async function main(args = process.argv.slice(2)) {
    const options = { auditKey: process.env.ORDIEU_AUDIT_KEY, allowLegacyUnsigned: process.env.ORDIEU_ALLOW_LEGACY_UNSIGNED === '1' };
    if (args.length===1 && args[0]==="--version") { const { RELEASE }=await import("./src/versioning/index.js"); console.log(JSON.stringify(RELEASE,null,2)); } else if (args[0] === "--local" && args[1]?.trim()) {
        const { runLocal } = await import("./src/local.js");
        await runLocal(args[1], args.slice(2));
    } else if (args.length === 0 || (args.length === 1 && args[0] === "--demo")) {
        run();
    } else if (args.length === 2 && ["--data", "--sqlite"].includes(args[0]) && args[1].trim()) {
        await runPersistent(args[1], { ...options, sqlite: args[0] === "--sqlite" });
    } else if (args.length === 4 && args[0] === "--migrate-json" && args[2] === "--sqlite" && args[1].trim() && args[3].trim()) {
        if (resolve(args[1]) === resolve(args[3])) throw new Error("Migration requires separate source and destination paths");
        const manager = CaseManager.fromSnapshot(JSON.parse(await readFile(args[1], "utf8")), options);
        await new SQLiteStorage(args[3], options).save(manager); // refuses any initialized destination
        console.log(`Migrated ${manager.getCaseStatistics().total} cases to SQLite`);
    } else if (args.length === 1 && args[0] === "--help") {
        console.log("Usage: ordieu [--version | --demo | --data <file> | --sqlite <file> | --migrate-json <source> --sqlite <destination> | --local <database> <command>]");
    } else {
        throw new Error("Invalid arguments. Run ordieu --help for usage.");
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(await realpath(process.argv[1]).catch(() => resolve(process.argv[1]))).href) {
    try { await main(); }
    catch (error) {
        console.error(`${error.name}: ${error.message}`);
        if (error.cause) console.error(`Cause: ${error.cause.message}`);
        process.exitCode = 1;
    }
}
