import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Ordieu, CaseManager, SQLiteStorage, migrateLegacy, caseReference, decodeCaseNumber, isValidToken, validateToken, allocateToken, TOKEN_CAPACITY } from '../src/index.js';
import { tokenSpace, ALPHABET } from '../src/guilds/token.js';
const exec=promisify(execFile);
const admin={id:'admin',admin:true}, member={id:'member',guild:'a'}, outsider={id:'outsider',guild:'b'};
const options={authenticate:ctx=>ctx?.id?{actorId:ctx.id,actorType:'user'}:undefined,authorize:({context,guildId})=>context.admin||guildId!==null&&context.guild===guildId};
const open=(database=':memory:',extra={})=>new Ordieu({database,...options,...extra});
// Node runs after hooks in registration order. Dispose in reverse acquisition
// order instead, so Windows never tries to unlink a live SQLite connection.
const cleanupStacks = new WeakMap();
function defer(t, release) {
    if (!cleanupStacks.has(t)) {
        const stack = [];
        cleanupStacks.set(t, stack);
        t.after(async () => {
            const errors = [];
            for (const cleanup of stack.reverse()) {
                try { await cleanup(); } catch (error) { errors.push(error); }
            }
            if (errors.length) throw new AggregateError(errors, 'Test resource cleanup failed');
        });
    }
    cleanupStacks.get(t).push(release);
}
async function tmp(t){const dir=await mkdtemp(join(tmpdir(),'ordieu-dev5-'));defer(t,()=>rm(dir,{recursive:true,force:true}));return dir;}
async function setup(t,db=':memory:',extra={}){const o=open(db,extra);defer(t,()=>o.close());const a=await o.guilds.register(admin,{id:'a',name:'Major League Esports',requestedToken:'MLE'}),b=await o.guilds.register(admin,{id:'b',name:'Elevate',requestedToken:'EBA'});return {o,a,b};}
const create=(g,ctx=admin,reason='Spam')=>g.cases.create(ctx,{username:'amillo',reason,subjectUserIds:['subject'],assignedModeratorIds:['mod']});
test('reference round trips and all specified boundary transitions',()=>{
    for(const [n,r] of [[1,'0001'],[9999,'9999'],[10000,'a0000'],[10001,'a0001'],[19999,'a9999'],[20000,'b0000'],[269999,'z9999'],[270000,'aa0000'],[280000,'ab0000'],[7029999,'zz9999'],[7030000,'aaa0000'],[182789999,'zzz9999'],[4752549999,'zzzz9999']]) {assert.equal(caseReference(n),'CASE-'+r);assert.equal(decodeCaseNumber('CASE-'+r),n);}
    for(const n of [Number.MAX_SAFE_INTEGER,9007199254740000,9007199254739999])assert.equal(decodeCaseNumber(caseReference(n)),n);
    for(const r of ['CASE-0000','CASE-A0000','CASE-10000','CASE-0001\n','MLE-CASE-0001','CASE-zzzzzzzzzzzzzzzz0000',null])assert.throws(()=>decodeCaseNumber(r));
    for(const n of [0,-1,1.5,Infinity,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>caseReference(n));
});
test('enumerates exact namespace capacities and validates reserved and repeat constraints',()=>{
    for(const length of [3,4]){let count=0;for(const token of tokenSpace(length))count++;assert.equal(count,TOKEN_CAPACITY[length]);}
    for(const s of ['AAU','AA1','A11','AB12','AABB'])assert.equal(isValidToken(s),true);
    for(const s of ['AAA','111','AB123','AAA1','aBC','A_1','AB\n','A123'])assert.equal(isValidToken(s),false);
    assert.deepEqual(validateToken('ORD'),{structural:true,reserved:true,assigned:false,valid:false});
});
test('allocator priority, ordered and unordered matching, alphabetic and numeric fallback',()=>{
    assert.deepEqual(allocateToken({name:'Major League Esports',requestedToken:'MLE'}),{token:'MLE',strategy:'requested'});
    assert.deepEqual(allocateToken({name:'ABC',requestedToken:'ORD'}),{token:'ABC',strategy:'ordered-name'});
    assert.deepEqual(allocateToken({name:'ABC',unavailable:['ABC']}),{token:'ACB',strategy:'unordered-name'});
    assert.equal(allocateToken({name:'A'}).strategy,'random-alphabetic');
    const unavailable=[...tokenSpace(3,ALPHABET)];assert.equal(allocateToken({name:'A',unavailable}).strategy,'random-alphanumeric');
    assert.throws(()=>allocateToken({name:'ABC',unavailable:[...tokenSpace(3)]}),/exhausted/);
});
test('guild registry preserves tokens through rename, retirement and public transition',async t=>{
    const {o,a}=await setup(t);await assert.rejects(o.guilds.register(member,{id:'c',name:'C'}),/authorized/);
    const official=await o.guilds.register(admin,{id:'ord',name:'Ordieu',official:true});assert.equal(official.token,'ORD');
    await assert.rejects(o.guilds.register(admin,{id:'ord2',name:'Ordieu',official:true}),/already/);
    await o.guilds.reserveToken(admin,'ABC','reserved');const c=await o.guilds.register(admin,{id:'c',name:'XYZ',requestedToken:'ABC'});assert.equal(c.token,'XYZ');
    assert.equal((await o.guilds.rename(admin,'a','Renamed')).token,a.token);assert.equal((await o.guilds.getByToken('MLE')).name,'Renamed');
    await o.guilds.retire(admin,'a');assert.equal(await o.guilds.get('a'),undefined);await assert.rejects(create(a),/retired/);
    assert.notEqual((await o.guilds.register(admin,{id:'d',name:'MLE',requestedToken:'MLE'})).token,'MLE');
    assert.equal(await o.guilds.phase(admin),'early');await o.guilds.openPublicAccess(admin);await o.guilds.openPublicAccess(admin);
    const e=await o.guilds.register(admin,{id:'e',name:'Four',requestedToken:'ABC'});assert.equal(e.token,'FOUR');assert.equal(c.token.length,3);
    await assert.rejects(o.guilds.retire(admin,'ord'),/Official/);await assert.rejects(o.guilds.register(admin,{id:'c',name:'Duplicate'}),/already/);
});
test('guild case isolation, authorization, audit and global committed sequences',async t=>{
    const notifications=[];const {o,a,b}=await setup(t,':memory:',{onCommitted:(action,payload)=>notifications.push([action,payload])});
    const a1=await create(a,member),b1=await create(b,outsider),a2=await create(a,member);
    assert.equal(a1.reference,b1.reference);assert.notEqual(a1.caseId,b1.caseId);assert.equal(a1.qualifiedReference,'MLE-CASE-0001');assert.equal(b1.qualifiedReference,'EBA-CASE-0001');assert.equal(a2.caseNumber,2);assert.equal(a1.globalCreationNumber,undefined);
    assert.equal((await a.cases.get(member,'MLE-CASE-0001')).caseId,a1.caseId);assert.equal((await a.cases.getById(member,a1.caseId)).caseId,a1.caseId);assert.equal(await a.cases.getById(member,b1.caseId),undefined);await assert.rejects(a.cases.getById(member,'bad'),/UUID/);await assert.rejects(a.cases.get(member,'EBA-CASE-0001'),/out-of-guild/);
    for(const operation of [()=>b.cases.get(member,'CASE-0001'),()=>b.cases.list(member),()=>b.cases.history(member,'CASE-0001'),()=>b.cases.statistics(member),()=>b.cases.close(member,'CASE-0001'),()=>b.data.export(member),()=>o.telemetry.counters(member),()=>create(a,{})])await assert.rejects(operation());
    await assert.rejects(a.cases.create(member,{username:'x',reason:'y',identity:null}),/identity/);
    await assert.rejects(a.cases.create(member,{username:'x',reason:'y',guildId:'b'}),/identity/);
    await assert.rejects(a.cases.create(member,{username:'x',reason:'y',actorId:'fake'}),/identity/);
    await assert.rejects(a.cases.create(member,{username:'',reason:'bad'}));await assert.rejects(a.cases.close(member,'CASE-0009'));
    assert.equal(await a.cases.close(member,'CASE-0001'),true);assert.equal(await a.cases.close(member,'CASE-0001'),false);assert.equal(await a.cases.updateReason(member,1,'Updated'),true);assert.equal(await a.cases.reopen(member,1),true);
    assert.equal((await b.cases.get(outsider,1)).reason,'Spam');assert.deepEqual(await a.cases.statistics(member),{total:2,open:2,closed:0});
    assert.equal((await a.cases.list(member,{subjectUserId:'subject'})).length,2);
    const history=await a.cases.history(member,1);assert.deepEqual(history.map(e=>e.sequence),[1,2,3,4]);assert.equal(history[0].actorId,'member');assert.equal(history[0].globalEventNumber,undefined);
    assert.deepEqual(await o.telemetry.counters(admin),{closed:1,created:3,events:6,reasonUpdated:1,reopened:1});
    const events=await o.telemetry.events(admin);assert.deepEqual(events.map(e=>e.global_event_number),[1,2,3,4,5,6]);assert.deepEqual(events.map(e=>e.action_sequence),[1,2,3,1,1,1]);assert.equal(notifications.length,6);
    assert.equal((await o.telemetry.events(admin,{after:3,limit:2})).length,2);const exported=await a.data.export(member);assert.equal(exported.cases.length,2);assert.ok(exported.cases.every(c=>c.guildId==='a'));assert.equal(exported.cases[0].history.length,4);
});
test('persistent concurrent allocations across independently opened roots and audit key verification',async t=>{
    const path=join(await tmp(t),'db.sqlite'),key='k'.repeat(32);const {o,a}=await setup(t,path,{auditKey:key});const second=open(path,{auditKey:key});defer(t,()=>second.close());const other=await second.guilds.get('a');
    await Promise.all(Array.from({length:20},(_,i)=>create(i%2?a:other)));assert.deepEqual((await a.cases.list(admin)).map(c=>c.caseNumber),Array.from({length:20},(_,i)=>i+1));
    assert.equal((await o.telemetry.counters(admin)).created,20);o.close();second.close();
    assert.throws(()=>open(path),/audit signature/);assert.throws(()=>open(path,{auditKey:'x'.repeat(32)}),/audit signature/);
    const reopened=open(path,{auditKey:key});defer(t,()=>reopened.close());assert.equal((await (await reopened.guilds.get('a')).cases.statistics(admin)).total,20);
    const db=new DatabaseSync(path);try { db.exec("UPDATE ordieu_cases SET reason='tampered' WHERE case_number=1"); } finally { db.close(); }await assert.rejects(reopened.telemetry.counters(admin),/integrity/);
});
test('failed mutation leaves counters untouched and clock rollback is preserved',async t=>{
    let time=new Date('2026-01-01T00:00:00.000Z');const {o,a}=await setup(t,':memory:',{clock:()=>time});await create(a);time=new Date('2025-01-01T00:00:00.000Z');await a.cases.close(admin,1);const h=await a.cases.history(admin,1);assert.equal(h[1].timestamp,h[0].timestamp);assert.equal(h[1].observedTimestamp,time.toISOString());
    time=new Date(NaN);await assert.rejects(create(a),/clock/);assert.equal((await o.telemetry.counters(admin)).created,1);
});
test('legacy migration explicitly maps null guilds, preserves UUIDs, history, and source bytes',async t=>{
    const dir=await tmp(t),source=join(dir,'legacy.sqlite'),destination=join(dir,'new.sqlite');const m=new CaseManager({actor:{actorId:'old',actorType:'user'}});
    const x=m.createCase('x','first'),y=m.createCase('y','second',undefined,{guildId:'b'}),z=m.createCase('z','third');m.closeCase(1);m.updateCaseReason(2,'updated');await new SQLiteStorage(source).save(m);const before=await readFile(source);
    const guilds=[{id:'a',name:'Alpha',requestedToken:'ALP'},{id:'b',name:'Beta',requestedToken:'BET'}];
    await assert.rejects(migrateLegacy({source,destination,mapping:{guilds,assignments:{1:'a'}}}),/mapping required/);
    await assert.rejects(migrateLegacy({source,destination,mapping:{guilds,assignments:{1:'a',2:'a',3:'a'}}}),/authoritative/);
    const report=await migrateLegacy({source,destination,mapping:{guilds,assignments:{1:'a',3:'a'}}});assert.equal(report.events,5);assert.equal(report.globalEventOrder,'reconstructed');assert.deepEqual(await readFile(source),before);
    const o=open(destination);defer(t,()=>o.close());const a=await o.guilds.get('a'),b=await o.guilds.get('b');assert.equal((await a.cases.get(admin,1)).caseId,x.caseId);assert.equal((await b.cases.get(admin,1)).caseId,y.caseId);assert.equal((await a.cases.get(admin,2)).caseId,z.caseId);assert.equal((await a.cases.get(admin,2)).legacyCaseNumber,3);assert.deepEqual(await a.cases.history(admin,1),m.getCaseHistory(1));assert.equal((await create(a)).caseNumber,3);assert.equal((await o.telemetry.counters(admin)).created,4);
    await assert.rejects(migrateLegacy({source,destination,mapping:{guilds,assignments:{1:'a',3:'a'}}}),/EEXIST/);
});
test('CLI persists across processes, no HTTP or Discord, separate process concurrency',async t=>{
    const path=join(await tmp(t),'cli.sqlite');const run=async(...a)=>JSON.parse((await exec(process.execPath,['app.js','--local',path,...a],{cwd:new URL('../',import.meta.url)})).stdout);
    await run('guild','register','a','Alpha','ALP');await Promise.all(Array.from({length:6},()=>run('case','a','create','local','reason')));assert.deepEqual((await run('case','a','list')).map(c=>c.caseNumber),[1,2,3,4,5,6]);assert.equal((await run('telemetry','counters')).events,6);
});

test('JSON migration signs new destination and failed SQL write rolls back sequences',async t=>{
    const dir=await tmp(t),source=join(dir,'legacy.json'),destination=join(dir,'new.sqlite'),key='s'.repeat(32);const m=new CaseManager();const c=m.createCase('x','y');await writeFile(source,JSON.stringify(m.toSnapshot()));
    await migrateLegacy({source,destination,format:'json',mapping:{guilds:[{id:'a',name:'Alpha'}],assignments:{1:'a'}},auditKey:key});
    const o=open(destination,{auditKey:key});defer(t,()=>o.close());const a=await o.guilds.get('a');assert.equal((await a.cases.get(admin,1)).caseId,c.caseId);
    const {GuildSQLiteStorage}=await import('../src/storage/guildSQLiteStorage.js');const {nextSequence}=await import('../src/telemetry/sequence.js');const storage=new GuildSQLiteStorage(destination,{auditKey:key});defer(t,()=>storage.close());
    assert.throws(()=>storage.write(db=>{nextSequence(db,'events');throw new Error('forced failure');}),/forced failure/);assert.equal((await o.telemetry.counters(admin)).events,1);assert.equal((await create(a)).caseNumber,2);
});


test('closing all file-backed roots releases SQLite files for immediate removal', async t => {
    const path = join(await tmp(t), 'release.sqlite');
    const {o, a} = await setup(t, path);
    await create(a);
    const second = open(path);
    defer(t, () => second.close());
    try {
        assert.equal((await (await second.guilds.get('a')).cases.statistics(admin)).total, 1);
    } finally {
        second.close();
        o.close();
    }
    // Windows refuses to unlink a database with a live SQLite file handle.
    await rm(path);
    // Cleanup also closes both roots again: disposal must be idempotent.
});

test('local CLI guild lifecycle, case history, reference tools and exports', async t => {
    const dir = await tmp(t), path = join(dir, 'commands.sqlite');
    const cli = (...args) => exec(process.execPath, ['app.js', '--local', path, ...args], {cwd:new URL('../',import.meta.url)});
    const run = async (...args) => JSON.parse((await cli(...args)).stdout);
    assert.match((await cli('help')).stdout, /Local Ordieu commands/);
    assert.equal(await run('reference','encode','10000'), 'CASE-a0000');
    assert.equal(await run('reference','decode','CASE-a0000'), 10000);
    await assert.rejects(cli('reference','encode','no'), /safe integer/);
    assert.equal((await run('guild','official','ord','Ordieu')).token,'ORD');
    await run('guild','register','a','Alpha','ALP');
    assert.equal((await run('guild','show','a')).token,'ALP');
    assert.equal((await run('guild','rename','a','Renamed')).name,'Renamed');
    assert.equal((await run('guild','token','ALP')).name,'Renamed');
    assert.equal((await run('guild','list')).length,2);
    assert.equal((await run('token','validate','AAA')).valid,false);
    await run('token','reserve','XYZ','Reserved for testing');
    const c=await run('case','a','create','local','initial');
    assert.equal((await run('case','a','get',c.reference)).caseId,c.caseId);
    assert.equal((await run('case','a','uuid',c.caseId)).caseId,c.caseId);
    assert.equal(await run('case','a','reason',c.reference,'updated'),true);
    assert.equal(await run('case','a','close',c.reference),true);
    assert.deepEqual(await run('case','a','stats'),{total:1,open:0,closed:1});
    assert.equal(await run('case','a','reopen',c.reference),true);
    assert.equal((await run('case','a','history',c.reference)).length,4);
    assert.equal((await run('case','a','list','{"status":"open"}')).length,1);
    assert.equal((await run('telemetry','events','1','2')).length,2);
    const output=join(dir,'export.json');
    assert.equal((await run('export','a',output)).cases,1);
    assert.equal(JSON.parse(await readFile(output,'utf8')).cases[0].caseId,c.caseId);
    assert.equal((await run('export','a')).cases.length,1);
    assert.equal(await run('phase','show'),'early');
    await run('phase','public');
    assert.equal(await run('phase','show'),'public');
    await run('guild','retire','a');
    await assert.rejects(cli('case','a','list'),/Guild not found/);
    await assert.rejects(cli('unknown'),/Unknown command/);
});
