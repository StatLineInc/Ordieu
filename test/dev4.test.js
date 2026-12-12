import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { CaseManager, CaseService, CaseStorage, SQLiteStorage, StorageError, StorageConflictError, ValidationError } from '../src/index.js';
import { seal } from '../src/cases/integrity.js';
const actor = { actorId: 'trusted-mod', actorType: 'user' };
const exec = promisify(execFile);
const cli = (...args) => exec(process.execPath, ['app.js', ...args], { cwd: new URL('../', import.meta.url) });
async function fixture(t, name) {
    const dir = await mkdtemp(join(tmpdir(), 'ordieu4-'));
    t.after(() => rm(dir,{recursive:true,force:true}));
    return join(dir,name);
}
function legacy(manager) {
    const s = manager.toSnapshot();
    return { version: 2, currentCase: s.currentCase, cases: s.cases.map(({username,reason,caseNumber,status})=>({username,reason,caseNumber,status})), history:s.history };
}
for (const [Backend, ext] of [[CaseStorage,'json'],[SQLiteStorage,'sqlite']]) {
    test(`${ext}: lifecycle events wait for commit, stale saves emit nothing`, async t => {
        const storage = new Backend(await fixture(t,'data.'+ext));
        const a = await storage.load(), b = await storage.load();
        const events = [], stale = [];
        a.on('caseCreated', e => events.push(e)); b.on('caseCreated', e => stale.push(e));
        a.createCase('a','spam',actor); b.createCase('b','spam',actor);
        assert.equal(events.length,0); assert.equal(stale.length,0);
        await storage.save(a); assert.equal(events.length,1);
        await assert.rejects(storage.save(b),StorageConflictError); assert.equal(stale.length,0);
        assert.equal((await storage.load()).getCase(1).caseId,events[0].case.caseId);
        await storage.save(a); assert.equal(events.length,1);
    });
    test(`${ext}: overlapping saves publish only committed event batches once`, async t => {
        const storage = new Backend(await fixture(t,'data.'+ext));
        const manager = await storage.load(); const events=[];
        for (const event of ['caseCreated','caseClosed','caseReopened']) manager.on(event,e=>events.push(e.entry.type+':'+e.entry.sequence));
        manager.createCase('a','b'); const first=storage.save(manager);
        manager.closeCase(1); const second=storage.save(manager);
        manager.reopenCase(1);
        await Promise.all([first,second]); assert.deepEqual(events,['created:1','statusUpdated:2']);
        await storage.save(manager); assert.deepEqual(events,['created:1','statusUpdated:2','statusUpdated:3']);
    });
    test(`${ext}: signed snapshots reject wrong/missing key, forged actors and MAC removal`, async t => {
        const path=await fixture(t,'data.'+ext), key=randomBytes(32);
        const storage=new Backend(path,{auditKey:key}); const manager=await storage.load();
        manager.createCase('a','b',actor); await storage.save(manager);
        await assert.rejects(new Backend(path).load(),StorageError);
        await assert.rejects(new Backend(path,{auditKey:randomBytes(32)}).load(),StorageError);
        assert.equal((await storage.load()).getCaseHistory(1)[0].actorId,actor.actorId);
        if (ext==='json') {
            const raw=JSON.parse(await readFile(path,'utf8')); const {integrity,auditMac,revision,...body}=raw;
            body.history[0][1][0].actorId='imposter';
            await writeFile(path,JSON.stringify({...seal(body),auditMac,revision}));
            await assert.rejects(storage.load(),StorageError);
            await writeFile(path,JSON.stringify({...seal(body),revision}));
        } else {
            const db=new DatabaseSync(path);
            const forged=manager.toSnapshot(); forged.history[0][1][0].actorId='imposter';
            const {integrity,...body}=forged; const resealed=seal(body);
            db.prepare('UPDATE ordieu_events SET entry=?').run(JSON.stringify(body.history[0][1][0]));
            db.prepare('UPDATE ordieu_meta SET integrity=?').run(resealed.integrity);
            await assert.rejects(storage.load(),StorageError);
            db.exec('UPDATE ordieu_meta SET audit_mac=NULL'); db.close();
        }
        await assert.rejects(storage.load(),StorageError);
    });
    test(`${ext}: commit cannot rewrite prior case identity or history even with new digest`, async t => {
        const storage=new Backend(await fixture(t,'data.'+ext)); const manager=await storage.load();
        manager.createCase('a','b',actor); await storage.save(manager);
        const raw=manager.toSnapshot(); raw.history[0][1][0].actorId='forged';
        const {integrity,...body}=raw; manager.toSnapshot=()=>seal(body);
        await assert.rejects(storage.save(manager),StorageError);
        assert.equal((await storage.load()).getCaseHistory(1)[0].actorId,actor.actorId);
    });
}
test('case identities and nested arrays are stable and independently copied',()=>{
    const m=new CaseManager(); const identity={guildId:'guild',subjectUserIds:['user-1','user-2'],assignedModeratorIds:['mod']};
    const c=m.createCase('display','spam',actor,identity); identity.subjectUserIds.push('fake'); c.subjectUserIds.pop();
    assert.equal(c.reference,'ORD-CASE-0001'); assert.equal(m.getCaseById(c.caseId).subjectUserIds.length,2);
    const copy=m.getCasesBySubject('user-2','guild')[0]; copy.assignedModeratorIds.pop();
    assert.equal(m.getCasesByGuild('guild')[0].assignedModeratorIds.length,1);
    assert.equal(m.getCasesBySubject('user-1','other').length,0);
    assert.deepEqual(CaseManager.fromSnapshot(m.toSnapshot()).getCaseById(c.caseId),m.getCase(1));
    assert.throws(()=>m.createCase('a','b',actor,{subjectUserIds:['a','a']}),ValidationError);
    assert.notEqual(new CaseManager().createCase('display','spam').caseId,c.caseId);
});
test('snapshot digest detects actor changes and legacy gaps are rejected',()=>{
    const m=new CaseManager(); m.createCase('a','b',actor); const s=m.toSnapshot(); s.history[0][1][0].actorId='forged';
    assert.throws(()=>CaseManager.fromSnapshot(s),/integrity/);
    const old=legacy(m); const a=CaseManager.fromSnapshot(old),b=CaseManager.fromSnapshot(old);
    assert.equal(a.getCase(1).caseId,b.getCase(1).caseId);
    old.currentCase=2; assert.throws(()=>CaseManager.fromSnapshot(old),ValidationError);
});
test('service authenticates and authorizes commands; never trusts caller actor fields',async t=>{
    const storage=new CaseStorage(await fixture(t,'data.json')); const events=[];
    const service=new CaseService(storage,{authenticate:async context=>context==='valid'?actor:undefined, authorize:async ({command,case:record})=>command.action==='createCase'?command.identity?.guildId==='guild':record?.guildId==='guild', onCommitted:(event,payload)=>events.push([event,payload])});
    const command={action:'createCase',username:'a',reason:'spam',identity:{guildId:'guild',subjectUserIds:['subject']}};
    await assert.rejects(service.execute('invalid',command),ValidationError);
    await assert.rejects(service.execute('valid',{...command,actorId:'fake'}),ValidationError);
    await assert.rejects(service.execute('valid',{...command,identity:{guildId:'other'}}),ValidationError);
    assert.equal(events.length,0); assert.equal((await storage.load()).getCases().length,0);
    const result=await service.execute('valid',command); assert.equal(events.length,1);
    await service.execute('valid',{action:'closeCase',caseNumber:result.caseNumber});
    assert.equal(events.length,2); assert.equal((await storage.load()).getCaseHistory(1)[1].actorId,actor.actorId);
});
test('SQLite rejects unrelated databases without adding tables, including empty files',async t=>{
    const path=await fixture(t,'unrelated.sqlite'); const db=new DatabaseSync(path);
    db.exec('CREATE TABLE unrelated(x); INSERT INTO unrelated VALUES (7)'); db.close(); const before=await readFile(path);
    const storage=new SQLiteStorage(path); await assert.rejects(storage.load(),StorageError); await assert.rejects(storage.save(new CaseManager()),StorageError);
    assert.deepEqual(await readFile(path),before);
    const empty=path+'.empty'; await writeFile(empty,''); await assert.rejects(new SQLiteStorage(empty).save(new CaseManager()),StorageError); assert.equal((await readFile(empty)).length,0);
});
test('legacy SQLite migration is explicit on save, preserves IDs and creates separate append-only rows',async t=>{
    const path=await fixture(t,'old.sqlite'); const m=new CaseManager(); m.createCase('a','b',actor); m.createCase('c','d',actor);
    const db=new DatabaseSync(path); db.exec('CREATE TABLE ordieu_snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), revision TEXT NOT NULL, snapshot TEXT NOT NULL) STRICT');
    db.prepare('INSERT INTO ordieu_snapshot VALUES (1,?,?)').run('old',JSON.stringify(legacy(m))); db.close();
    const storage=new SQLiteStorage(path); const before=await readFile(path); const loaded=await storage.load(); assert.deepEqual(await readFile(path),before);
    loaded.closeCase(1,actor); await storage.save(loaded);
    const check=new DatabaseSync(path); assert.equal(check.prepare('PRAGMA application_id').get().application_id,0x4f524449);
    assert.equal(check.prepare('PRAGMA user_version').get().user_version,1);
    assert.equal(check.prepare('SELECT COUNT(*) AS n FROM ordieu_cases').get().n,2);
    assert.equal(check.prepare('SELECT COUNT(*) AS n FROM ordieu_events').get().n,3);
    assert.equal(check.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name='ordieu_snapshot'").get().n,0);
    const untouched=check.prepare('SELECT * FROM ordieu_events WHERE case_number=2').get(); check.close();
    loaded.updateCaseReason(1,'new',actor); await storage.save(loaded);
    const after=new DatabaseSync(path); assert.deepEqual(after.prepare('SELECT * FROM ordieu_events WHERE case_number=2').get(),untouched); after.close();
    assert.deepEqual((await storage.load()).toSnapshot(),loaded.toSnapshot());
});
test('SQLite lock waiting does not block the main event loop', {timeout:10000},async t=>{
    const path=await fixture(t,'busy.sqlite'); const storage=new SQLiteStorage(path); const m=await storage.load(); m.createCase('a','b'); await storage.save(m);
    const db=new DatabaseSync(path); db.exec('BEGIN IMMEDIATE'); m.closeCase(1);
    let timerRan=false; const timer=setTimeout(()=>{timerRan=true;db.exec('ROLLBACK');},100);
    try { await storage.save(m); assert.equal(timerRan,true); } finally { clearTimeout(timer); if(!timerRan) db.exec('ROLLBACK'); db.close(); }
});
test('zero-length and whitespace JSON files are rejected without rewriting',async t=>{
    const path=await fixture(t,'empty.json'); for(const text of ['','  \n']) { await writeFile(path,text); const s=new CaseStorage(path); await assert.rejects(s.load(),StorageError); await assert.rejects(s.save(new CaseManager()),StorageError); assert.equal(await readFile(path,'utf8'),text); }
});
test('CLI help, demo, invalid arguments, JSON report, same-path migration and invalid source',async t=>{
    const path=await fixture(t,'data.json'); assert.match((await cli('--help')).stdout,/Usage:/); assert.match((await cli('--demo')).stdout,/total: 4/);
    assert.match((await cli('--data',path)).stdout,/total: 0/);
    for(const args of [['--wat'],['--data',''],['--sqlite'],['--migrate-json',path,'--sqlite',path],['--migrate-json',path,'--sqlite',path+'.db']]) await assert.rejects(cli(...args),e=>e.code===1);
});
test('keyed legacy import requires explicit opt-in, then signed reload works without it',async t=>{
    const path=await fixture(t,'legacy.json'); const m=new CaseManager();m.createCase('a','b',actor); await writeFile(path,JSON.stringify(legacy(m)));
    const key=randomBytes(32); await assert.rejects(new CaseStorage(path,{auditKey:key}).load(),StorageError);
    const importing=new CaseStorage(path,{auditKey:key,allowLegacyUnsigned:true}); await importing.save(await importing.load());
    assert.equal((await new CaseStorage(path,{auditKey:key}).load()).getCase(1).username,'a');
});
test('concurrent service commands notify only the successful writer',async t=>{
    const storage=new CaseStorage(await fixture(t,'service-race.json')); const events=[];
    let arrivals=0, release; const barrier=new Promise(resolve=>{release=resolve;});
    const service=new CaseService(storage,{authenticate:()=>actor,authorize:async()=>{if(++arrivals===2)release(); await barrier;return true;},onCommitted:(event,payload)=>events.push(payload)});
    const make=username=>service.execute({}, {action:'createCase',username,reason:'spam'});
    const results=await Promise.allSettled([make('a'),make('b')]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.ok(results.find(r=>r.status==='rejected').reason instanceof StorageConflictError);
    assert.equal(events.length,1); assert.equal((await storage.load()).getCase(1).caseId,events[0].case.caseId);
});
test('signed CLI migration verifies source instead of silently stripping authentication',async t=>{
    const path=await fixture(t,'signed.json'), dest=path+'.sqlite', key=randomBytes(32).toString('hex');
    const storage=new CaseStorage(path,{auditKey:key});const m=await storage.load();m.createCase('a','b',actor);await storage.save(m);
    await assert.rejects(cli('--migrate-json',path,'--sqlite',dest),e=>e.code===1 && /signature/.test(e.stderr));
    const options={cwd:new URL('../',import.meta.url),env:{...process.env,ORDIEU_AUDIT_KEY:key}};
    assert.match((await exec(process.execPath,['app.js','--migrate-json',path,'--sqlite',dest],options)).stdout,/Migrated 1 cases/);
    assert.deepEqual((await new SQLiteStorage(dest,{auditKey:key}).load()).toSnapshot(),m.toSnapshot());
});
