import { CaseManager } from "./cases/caseManager.js";
import { CaseStorage } from "./storage/caseStorage.js";
import { SQLiteStorage } from "./storage/sqliteStorage.js";
import { statuses } from "./cases/statuses.js";

function seedExample(caseManager) {
    caseManager.createCase("amillo", "Spam");
    caseManager.createCase("amillo", "Harassment");
    caseManager.createCase("user2", "Rule violation");
    caseManager.createCase("user3", "Spam");
    caseManager.closeCase(2);
    caseManager.closeCase(4);
}

function report(caseManager) {
    console.log("app.js init completed");
    // Stable plain-text output even in color-enabled terminals and child processes.
    console.dir(caseManager.getCasesByStatus(statuses.open), { colors: false });
    console.dir(caseManager.getCasesByUsername("amillo"), { colors: false });
    console.dir(caseManager.getCaseNumbers(), { colors: false });
    console.dir(caseManager.getCaseStatistics(), { colors: false });
}

export function run() {
    const caseManager = new CaseManager({ actor: { actorId: "ordieu-demo", actorType: "system" } });
    seedExample(caseManager);
    report(caseManager);
    return caseManager;
}

/** Persistent mode never inserts demo data or writes a snapshot implicitly. */
export async function runPersistent(filePath, { sqlite = false, ...options } = {}) {
    const storage = sqlite ? new SQLiteStorage(filePath, options) : new CaseStorage(filePath, options);
    const caseManager = await storage.load({ strict: true, requireActor: true });
    report(caseManager);
    return caseManager;
}
