import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, openSync, closeSync, linkSync, unlinkSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { StorageConflictError } from '../cases/errors.js';
import { validateSnapshot } from '../cases/snapshot.js';
import { verifyStoredSnapshot } from '../cases/integrity.js';
import { assertAppendOnly } from './appendOnly.js';

const { path, operation, snapshot, expectedRevision, auditKey, allowLegacyUnsigned } = workerData;
const APP_ID = 0x4f524449; // ORDI
const SCHEMA_VERSION = 1;
const schema = `
CREATE TABLE ordieu_meta (id INTEGER PRIMARY KEY CHECK(id=1), revision TEXT NOT NULL, version INTEGER NOT NULL, current_case INTEGER NOT NULL, integrity TEXT NOT NULL, audit_mac TEXT) STRICT;
CREATE TABLE ordieu_cases (case_number INTEGER PRIMARY KEY, case_id TEXT NOT NULL UNIQUE, reference TEXT NOT NULL, username TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL, guild_id TEXT, subject_ids TEXT NOT NULL, moderator_ids TEXT NOT NULL) STRICT;
CREATE TABLE ordieu_events (case_number INTEGER NOT NULL REFERENCES ordieu_cases(case_number), sequence INTEGER NOT NULL, entry TEXT NOT NULL, PRIMARY KEY(case_number,sequence)) STRICT;
CREATE INDEX ordieu_guild_idx ON ordieu_cases(guild_id);
PRAGMA application_id = ${APP_ID}; PRAGMA user_version = ${SCHEMA_VERSION};`;
const names = db => db.prepare("SELECT name, type, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
const compact = sql => sql.toLowerCase().replace(/\s+/g, '').replace(/ifnotexists/g, '');
const legacySql = 'CREATE TABLE ordieu_snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), revision TEXT NOT NULL, snapshot TEXT NOT NULL) STRICT';
function identify(db) {
    const id = db.prepare('PRAGMA application_id').get().application_id;
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const objects = names(db);
    if (id === APP_ID && version === SCHEMA_VERSION && objects.map(o => `${o.type}:${o.name}`).join(',') === 'table:ordieu_cases,table:ordieu_events,index:ordieu_guild_idx,table:ordieu_meta') {
        const expected = schema.split(';').slice(0,4).map(x => compact(x));
        if (objects.every(o => expected.includes(compact(o.sql)))) return 'current';
    }
    if (id === 0 && version === 0 && objects.length === 1 && objects[0].type === 'table' && objects[0].name === 'ordieu_snapshot' && compact(objects[0].sql) === compact(legacySql)) return 'legacy';
    throw new Error('Not an Ordieu database or unsupported Ordieu schema; use a new destination path');
}
function exists(file) {
    try { statSync(file); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}
function openDb(file, readOnly = false) {
    const db = new DatabaseSync(file, { readOnly });
    try { db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;'); if (!readOnly) db.exec('PRAGMA synchronous = FULL;'); return db; }
    catch (e) { db.close(); throw e; }
}
function token(revision, raw) {
    return createHash('sha256').update(JSON.stringify([revision, raw])).digest('hex');
}
function readState(db, kind) {
    if (kind === 'legacy') {
        const row = db.prepare('SELECT revision, snapshot FROM ordieu_snapshot WHERE id=1').get();
        return row ? { revision: token(row.revision, row.snapshot), snapshot: JSON.parse(row.snapshot) } : { revision: null, snapshot: null };
    }
    const meta = db.prepare('SELECT * FROM ordieu_meta WHERE id=1').get();
    if (!meta) throw new Error('Ordieu metadata row missing');
    const cases = db.prepare('SELECT * FROM ordieu_cases ORDER BY case_number').all().map(r => ({
        username: r.username, reason: r.reason, caseNumber: r.case_number, status: r.status, caseId: r.case_id, reference: r.reference,
        guildId: r.guild_id, subjectUserIds: JSON.parse(r.subject_ids), assignedModeratorIds: JSON.parse(r.moderator_ids)
    }));
    const history = new Map(cases.map(c => [c.caseNumber, []]));
    for (const row of db.prepare('SELECT * FROM ordieu_events ORDER BY case_number, sequence').iterate()) {
        const entry = JSON.parse(row.entry);
        if (!history.has(row.case_number) || row.sequence !== entry.sequence) throw new Error('Inconsistent event row');
        history.get(row.case_number).push(entry);
    }
    const raw = { version: meta.version, currentCase: meta.current_case, cases, history: [...history], integrity: meta.integrity,
        ...(meta.audit_mac === null ? {} : { auditMac: meta.audit_mac }) };
    return { revision: token(meta.revision, raw), snapshot: raw };
}
function verified(raw) {
    const normalized = validateSnapshot(raw);
    verifyStoredSnapshot(raw, normalized, auditKey, allowLegacyUnsigned);
    return normalized;
}
function writeState(db, next, previous) {
    const upsert = db.prepare(`INSERT INTO ordieu_cases VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(case_number) DO UPDATE SET reason=excluded.reason,status=excluded.status`);
    const insertEvent = db.prepare('INSERT INTO ordieu_events VALUES (?,?,?)');
    for (const c of next.cases) {
        const old = previous?.cases[c.caseNumber-1];
        if (!old || old.reason !== c.reason || old.status !== c.status) upsert.run(c.caseNumber,c.caseId,c.reference,c.username,c.reason,c.status,c.guildId,JSON.stringify(c.subjectUserIds),JSON.stringify(c.assignedModeratorIds));
    }
    for (const [n, entries] of next.history) {
        const offset = previous?.history[n-1]?.[1].length ?? 0;
        for (const e of entries.slice(offset)) insertEvent.run(n,e.sequence,JSON.stringify(e));
    }
    db.prepare('INSERT INTO ordieu_meta VALUES (1,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,version=excluded.version,current_case=excluded.current_case,integrity=excluded.integrity,audit_mac=excluded.audit_mac')
        .run(randomUUID(), next.version, next.currentCase, next.integrity, next.auditMac ?? null);
    return readState(db, 'current').revision;
}
function transaction(db, callback, mode = 'IMMEDIATE') {
    db.exec(`BEGIN ${mode}`);
    try { const result = callback(); db.exec('COMMIT'); return result; }
    catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
}
function commitExisting() {
    const db = openDb(path);
    try { return transaction(db, () => {
        const kind = identify(db);
        const old = readState(db, kind);
        if (old.revision !== expectedRevision) throw new StorageConflictError();
        const previous = old.snapshot === null ? undefined : verified(old.snapshot);
        if (previous) assertAppendOnly(previous, snapshot);
        if (kind === 'legacy') { db.exec('DROP TABLE ordieu_snapshot;'); db.exec(schema); }
        return writeState(db, snapshot, kind === 'legacy' ? undefined : previous);
    }); } finally { db.close(); }
}
function commitNew() {
    if (expectedRevision !== null) throw new StorageConflictError();
    mkdirSync(dirname(path), { recursive: true });
    // Publish only a fully initialized database, avoiding adoption of an unrelated empty file.
    const temporary = `${path}.${randomUUID()}.tmp`;
    closeSync(openSync(temporary, 'wx', 0o600));
    try {
        const db = openDb(temporary);
        let revision;
        try { revision = transaction(db, () => { db.exec(schema); return writeState(db, snapshot); }); }
        finally { db.close(); }
        try { linkSync(temporary, path); return revision; }
        catch (e) { if (e.code === 'EEXIST') return commitExisting(); throw e; }
    } finally { try { unlinkSync(temporary); } catch {} }
}
function run() {
    if (operation === 'read') {
        if (!exists(path)) return { revision: null, snapshot: null };
        const db = openDb(path, true);
        try { return transaction(db, () => readState(db, identify(db)), 'DEFERRED'); } finally { db.close(); }
    }
    if (operation !== 'commit') throw new Error('Unknown SQLite worker operation');
    verified(snapshot);
    return exists(path) ? commitExisting() : commitNew();
}
try { parentPort.postMessage({ result: run() }); }
catch (e) { parentPort.postMessage({ error: { name: e.name, message: e.message } }); }
