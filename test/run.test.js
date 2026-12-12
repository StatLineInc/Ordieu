import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

test("importing the startup and case modules has no side effects", () => {
    const output = execFileSync(process.execPath, [
        "--input-type=module",
        "-e",
        'import "./src/run.js"; import "./src/cases/caseManager.js";'
    ], { cwd: root, encoding: "utf8" });

    assert.equal(output, "");
});

test("app.js runs the existing example workflow", () => {
    const output = execFileSync(process.execPath, ["app.js"], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, FORCE_COLOR: "0" }
    });

    assert.match(output, /^app\.js init completed\n/);
    assert.match(output, /\[ 1, 2, 3, 4 \]/);
    assert.match(output, /\{ open: 2, closed: 2, total: 4 \}/);
});

// Reproduce a PowerShell/CI environment that forces ANSI colors on child output.
test("CLI reports stay plain text even with FORCE_COLOR=1", () => {
    const output = execFileSync(process.execPath, ["app.js", "--demo"], {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, FORCE_COLOR: "1" }
    });
    assert.match(output, /\{ open: 2, closed: 2, total: 4 \}/);
    assert.ok(!output.includes("\x1b"), "report must not include ANSI escapes");
});
