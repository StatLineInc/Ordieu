import { DatabaseSync } from 'node:sqlite';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdirSync, openSync, closeSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { seal, normalizeKey } from '../cases/integrity.js';
import { ValidationError, StorageError } from '../cases/errors.js';
import { RELEASE, ReleaseError } from '../versioning/index.js';
import { ACTIONS } from '../telemetry/sequence.js';

const APP_ID = 0x4f524449;
const schemaV2 = `
CREATE TABLE ordieu_meta (id INTEGER PRIMARY KEY CHECK(id=1), phase TEXT NOT NULL CHECK(phase IN ('early','public')), integrity TEXT NOT NULL, audit_mac TEXT) STRICT;
CREATE TABLE ordieu_guilds (guild_id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, registered_at TEXT NOT NULL, strategy TEXT NOT NULL, retired_at TEXT) STRICT;
CREATE TABLE ordieu_guild_counters (guild_id TEXT PRIMARY KEY REFERENCES ordieu_guilds(guild_id), last_case_number INTEGER NOT NULL CHECK(last_case_number>=0)) STRICT;
CREATE TABLE ordieu_reserved_tokens (token TEXT PRIMARY KEY, reason TEXT NOT NULL) STRICT;
CREATE TABLE ordieu_global_counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL CHECK(value>=0)) STRICT;
CREATE TABLE ordieu_cases (case_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL REFERENCES ordieu_guilds(guild_id), case_number INTEGER NOT NULL CHECK(case_number>=1), global_creation_number INTEGER NOT NULL UNIQUE CHECK(global_creation_number>=1), username TEXT NOT NULL, reason TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','closed')), subject_ids TEXT NOT NULL, moderator_ids TEXT NOT NULL, legacy_reference TEXT, legacy_case_number INTEGER, UNIQUE(guild_id,case_number)) STRICT;
CREATE TABLE ordieu_events (global_event_number INTEGER PRIMARY KEY CHECK(global_event_number>=1), case_id TEXT NOT NULL REFERENCES ordieu_cases(case_id), case_sequence INTEGER NOT NULL CHECK(case_sequence>=1), action TEXT NOT NULL CHECK(action IN ('created','closed','reopened','reasonUpdated')), action_sequence INTEGER NOT NULL CHECK(action_sequence>=1), entry TEXT NOT NULL, UNIQUE(case_id,case_sequence), UNIQUE(action,action_sequence)) STRICT;
CREATE INDEX ordieu_events_case_idx ON ordieu_events(case_id,case_sequence);
PRAGMA application_id=${APP_ID}; PRAGMA user_version=2;`;
const additions = `
CREATE TABLE ordieu_release (id INTEGER PRIMARY KEY CHECK(id=1), release_id TEXT NOT NULL, contract TEXT NOT NULL) STRICT;
CREATE TABLE ordieu_idempotency (guild_id TEXT NOT NULL REFERENCES ordieu_guilds(guild_id), actor_type TEXT NOT NULL, actor_id TEXT NOT NULL, request_key TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(guild_id,actor_type,actor_id,request_key)) STRICT;
PRAGMA user_version=3;`;
const schema = schemaV2 + additions;
const tables = ['ordieu_guilds','ordieu_guild_counters','ordieu_reserved_tokens','ordieu_global_counters','ordieu_cases','ordieu_events'];
const order = ['guild_id','guild_id','token','name','global_creation_number','global_event_number'];
const schemaObjects = db => db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
function expectedObjects(version) { const db=new DatabaseSync(':memory:'); try { db.exec(version===2?schemaV2:schema); return JSON.stringify(schemaObjects(db)); } finally { db.close(); } }
const expected = new Map();
function same(a,b) { return typeof a === 'string' && typeof b === 'string' && /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex')); }

/** Synchronous transactions intentionally suit a local, single-machine application. */
export class GuildSQLiteStorage {
    #db; #key; #closed=false;
    constructor(path, { auditKey, createOnly = false, adoptDev5 = false } = {}) {
        this.#key=normalizeKey(auditKey);
        if(typeof adoptDev5!=='boolean') throw new TypeError('adoptDev5 must be boolean');
        if (typeof path !== 'string' || !path.trim()) throw new ValidationError('Database path required');
        let fresh=path === ':memory:';
        if (!fresh) {
            path=resolve(path); mkdirSync(dirname(path),{recursive:true});
            try { const fd=openSync(path,'wx',0o600); closeSync(fd); fresh=true; }
            catch(e) { if(e.code!=='EEXIST') throw e; if(createOnly) throw new StorageError('Destination already exists'); }
        }
        try {
            this.#db=new DatabaseSync(path);
            this.#db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;');
            if(fresh) this.#transaction(true,db=>{
                db.exec(schema);
                this.#bindRelease();
                db.prepare("INSERT INTO ordieu_meta VALUES (1,'early','',NULL)").run();
                db.prepare('INSERT INTO ordieu_reserved_tokens VALUES (?,?)').run('ORD','Official Ordieu token');
                for(const key of ['events',...ACTIONS]) db.prepare('INSERT INTO ordieu_global_counters VALUES (?,0)').run(key);
                this.#writeSeal();
            },false);
            else this.#transaction(adoptDev5,db=>{
                if(db.prepare('PRAGMA user_version').get().user_version===2 && db.prepare('PRAGMA application_id').get().application_id===APP_ID){
                    if(!adoptDev5) throw new ReleaseError('Unbound dev.5-format store; back up, stop dev.5 writers and explicitly adoptDev5');
                    this.#verify(2);
                    db.exec(additions); this.#bindRelease(); this.#writeSeal();
                } else this.#verify();
            },false);
        } catch(e) { this.#db?.close(); if(fresh&&path!==':memory:') { try{unlinkSync(path);}catch{} } throw e; }
    }
    #bindRelease() { this.#db.prepare('INSERT INTO ordieu_release VALUES (1,?,?)').run(RELEASE.id,RELEASE.contract); }
    #digest(version=3) {
        const db=this.#db;
        const meta=db.prepare('SELECT phase FROM ordieu_meta WHERE id=1').get();
        if(!meta) throw new StorageError('Missing Ordieu metadata');
        const data=Object.fromEntries(tables.map((t,i)=>[t,db.prepare(`SELECT * FROM ${t} ORDER BY ${order[i]}`).all()]));
        if(version===2)return seal({schema:2,phase:meta.phase,...data}).integrity;
        const release=db.prepare('SELECT * FROM ordieu_release ORDER BY id').all();
        const idempotency=db.prepare('SELECT * FROM ordieu_idempotency ORDER BY guild_id,actor_type,actor_id,request_key').all();
        return seal({schema:3,phase:meta.phase,...data,release,idempotency}).integrity;
    }
    #mac(digest,version=3) { return this.#key ? createHmac('sha256',this.#key).update(`ordieu-guild-sqlite-v${version}\0`+digest).digest('hex') : null; }
    #verify(version=3) {
        if(!expected.has(version))expected.set(version,expectedObjects(version));
        if(this.#db.prepare('PRAGMA application_id').get().application_id!==APP_ID || this.#db.prepare('PRAGMA user_version').get().user_version!==version || JSON.stringify(schemaObjects(this.#db))!==expected.get(version)) throw new StorageError('Not a guild-scoped Ordieu database; migrate legacy data to a new path');
        const row=this.#db.prepare('SELECT integrity,audit_mac FROM ordieu_meta WHERE id=1').get();
        const digest=this.#digest(version);
        if(!row || !same(row.integrity,digest)) throw new StorageError('Guild database integrity verification failed');
        if(row.audit_mac!==null || this.#key) if(!same(row.audit_mac,this.#mac(digest,version))) throw new StorageError('Invalid database audit signature or missing key');
        if(version===3){const r=this.#db.prepare('SELECT release_id,contract FROM ordieu_release WHERE id=1').get();if(r?.release_id!==RELEASE.id||r.contract!==RELEASE.contract)throw new ReleaseError('Store is bound to a different release or contract');}
        if(this.#db.prepare('PRAGMA foreign_key_check').get()) throw new StorageError('Invalid foreign key relationship');
    }
    #writeSeal() { const digest=this.#digest(); this.#db.prepare('UPDATE ordieu_meta SET integrity=?,audit_mac=? WHERE id=1').run(digest,this.#mac(digest)); }
    #transaction(write,fn,verify=true) {
        if(this.#closed) throw new StorageError('Database is closed');
        const db=this.#db;
        db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
        try { if(verify) this.#verify(); const result=fn(db); if(write&&verify) this.#writeSeal(); db.exec('COMMIT'); return result; }
        catch(e) { try{db.exec('ROLLBACK');}catch{} throw e; }
    }
    read(fn) { return this.#transaction(false,fn); }
    write(fn) { return this.#transaction(true,fn); }
    close() { if(!this.#closed){this.#db.close();this.#closed=true;} }
}
