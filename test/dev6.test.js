import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, copyFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Ordieu,openSDK,createTestSDK,DiscordAdapter,fromInteraction,RELEASE,parseRelease,validateHistory,validateCatalog,planUpgrade,ReleaseError,ValidationError } from 'ordieu';
const auth={authenticate:()=>({actorId:'admin',actorType:'user'}),authorize:()=>true};
const input={username:'subject',reason:'spam',subjectUserIds:['subject-id']};
function temp(t){const dir=mkdtempSync(join(tmpdir(),'ordieu-dev6-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;}
test('release identity, classification, cumulative drops and lifecycle',()=>{
 assert.equal(RELEASE.id,'dev.6');assert.equal(parseRelease('v1@compatibility-drop2').id,'v1@compat-drop2');
 const one=['v1@release','v1@fix1-drop1','v1@hot1-drop2','v1@compat-drop3','v1@harden1-drop4','v1@lock-drop5'];
 const two=['v2@release','v2@compat-drop1'];assert.equal(validateHistory(one).state,'locked');
 assert.equal(validateCatalog([{from:'dev.6',history:one},{from:'dev.8',history:two},{from:'dev.9',history:['v3@release']}])[1].state,'compat');
 for(const h of [['v1@release','v1@fix1-drop2'],['v1@release','v1@fix2-drop1'],['v1@release','v1@lock-drop1'],[...one,'v1@fix2-drop6']])assert.throws(()=>validateHistory(h),ReleaseError);
 assert.throws(()=>validateCatalog([{from:'dev.6',history:one}]),ReleaseError);assert.throws(()=>parseRelease('v1.2.3'),ReleaseError);
 assert.equal(planUpgrade('v1@release','v1@hot1-drop2').kind,'optional-maintenance');assert.equal(planUpgrade('v1@release','v2@release').kind,'explicit-redevelopment');assert.equal(planUpgrade('v1@lock-drop5','v1@fix2-drop6').kind,'unsupported-history');
});
test('exact SDK pin, persistence, idempotency, listeners, replay and pagination',async t=>{
 const path=join(temp(t),'store.sqlite');assert.throws(()=>openSDK({...auth,database:path,release:'v1@release'}),ReleaseError);assert.equal(existsSync(path),false);assert.throws(()=>openSDK({...auth,database:':memory:',release:'dev.6'}));
 let o=openSDK({...auth,database:path,release:'dev.6'});try{
 const g=await o.guilds.register({}, {id:'g',name:'Guild'}), other=await o.guilds.register({}, {id:'other',name:'Other'});const received=[];const off=o.events.on('case.created',e=>received.push(e));
 const [a,b]=await Promise.all([g.cases.create({},input,{idempotencyKey:'1'}),g.cases.create({},input,{idempotencyKey:'1'})]);assert.deepEqual(a,b);assert.equal(received.length,1);assert.equal(received[0].type,'case.created');off();
 await assert.rejects(g.cases.create({}, {...input,reason:'different'},{idempotencyKey:'1'}),ValidationError);await other.cases.create({},input);await g.cases.create({}, {...input,username:'second'});await g.cases.close({},1);
 const page=await g.cases.page({}, {limit:1,filter:{subjectUserId:'subject-id'}});assert.equal(page.hasMore,true);assert.equal((await g.cases.page({}, {after:page.nextCursor,limit:1})).items[0].caseNumber,2);
 const replay=await g.cases.events({}, {limit:2});assert.deepEqual(replay.items.map(x=>x.cursor),[1,2]);assert.equal(replay.hasMore,true);assert.equal((await g.cases.events({}, {after:2})).items[0].type,'case.closed');assert.equal((await o.telemetry.counters({})).events,4);
 o.close();o=openSDK({...auth,database:path,release:'dev.6'});const again=await o.guilds.get('g');assert.deepEqual(await again.cases.create({},input,{idempotencyKey:'1'}),a);assert.equal((await again.cases.get({},1)).status,'closed');assert.equal((await again.cases.events({})).items.length,3);
 }finally{o.close();}
});
test('signed dev.5 fixture requires explicit adoption, preserves history, rejects wrong key',async t=>{
 const path=join(temp(t),'copy.sqlite');copyFileSync(new URL('./fixtures/dev5.sqlite',import.meta.url),path);const key='fixture-key-32-bytes-minimum-123456';const before=readFileSync(path);
 assert.throws(()=>new Ordieu({...auth,database:path,auditKey:key}),ReleaseError);assert.deepEqual(readFileSync(path),before);
 assert.throws(()=>new Ordieu({...auth,database:path,auditKey:'wrong-key-32-bytes-minimum-123456',adoptDev5:true}),/signature/);assert.deepEqual(readFileSync(path),before);
 const o=new Ordieu({...auth,database:path,auditKey:key,adoptDev5:true});try{const g=await o.guilds.get('fixture');assert.equal((await g.cases.get({},1)).status,'closed');assert.equal((await g.cases.history({},1)).length,2);assert.equal((await g.cases.create({},input)).caseNumber,2);}finally{o.close();}
 const db=new DatabaseSync(path);assert.equal(db.prepare('PRAGMA user_version').get().user_version,3);assert.equal(db.prepare('SELECT release_id FROM ordieu_release').get().release_id,'dev.6');db.close();
 const reopened=new Ordieu({...auth,database:path,auditKey:key});reopened.close();
});
test('Discord adapter rejects unverified contexts and cross-guild access, harness supports testing',async()=>{
 const verified=new WeakMap();const ctx={guildId:'g'}, other={guildId:'other'}, noRole={guildId:'g'};verified.set(ctx,{userId:'u',guildId:'g',roleIds:['mod']});verified.set(other,{userId:'u',guildId:'other',roleIds:['mod']});verified.set(noRole,{userId:'u',guildId:'g',roleIds:[]});
 const o=new Ordieu({...DiscordAdapter({resolveIdentity:c=>verified.get(c),moderatorRoles:['mod'],allowGlobal:({action})=>action==='guild.register'})});try{
 const g=await o.guilds.register(ctx,{id:'g',name:'Guild'});const bound=await fromInteraction(o,ctx);assert.equal((await bound.cases.create(input)).caseNumber,1);await assert.rejects(g.cases.get(other,1),ValidationError);await assert.rejects(g.cases.get(noRole,1),ValidationError);await assert.rejects(g.cases.get({guildId:'g'},1),ValidationError);await assert.rejects(g.data.export(ctx),ValidationError);await assert.rejects(o.telemetry.counters(ctx),ValidationError);
 }finally{o.close();}
 const h=createTestSDK();try{const c=h.context();const g=await h.ordieu.guilds.register(c,{id:'test',name:'Test'});await assert.rejects(g.cases.list({}),ValidationError);assert.equal((await g.cases.create(c,input)).caseNumber,1);}finally{h.close();}
});
test('tampered release metadata is rejected by integrity verification',t=>{const path=join(temp(t),'db.sqlite');new Ordieu({...auth,database:path}).close();const db=new DatabaseSync(path);db.exec("UPDATE ordieu_release SET release_id='v2@release'");db.close();assert.throws(()=>new Ordieu({...auth,database:path}),/integrity/);});
