import { CaseManager } from './caseManager.js';
import { caseReference as legacyReference, normalizeIdentity, validCaseId } from './identity.js';
import { caseReference, decodeCaseNumber, qualifiedCaseReference } from './reference.js';
import { seal } from './integrity.js';
import { ValidationError, CaseNotFoundError } from './errors.js';
import { requireGuild } from '../guilds/guildManager.js';
import { eventAction, nextSequence } from '../telemetry/sequence.js';

export function publicCase(row,guild) {
    if(!row)return undefined;
    return {caseId:row.case_id,guildId:row.guild_id,caseNumber:row.case_number,reference:caseReference(row.case_number),qualifiedReference:qualifiedCaseReference(guild,row.case_number),username:row.username,reason:row.reason,status:row.status,subjectUserIds:JSON.parse(row.subject_ids),assignedModeratorIds:JSON.parse(row.moderator_ids),...(row.legacy_reference===null?{}:{legacyReference:row.legacy_reference,legacyCaseNumber:row.legacy_case_number})};
}
export function appendEvent(db,caseId,entry,creationNumber) {
    const action=eventAction(entry);
    const actionNumber=creationNumber??nextSequence(db,action);
    const eventNumber=nextSequence(db,'events');
    db.prepare('INSERT INTO ordieu_events VALUES (?,?,?,?,?,?)').run(eventNumber,caseId,entry.sequence,action,actionNumber,JSON.stringify(entry));
    return {globalEventNumber:eventNumber,action,actionSequence:actionNumber};
}
export function allocateCaseNumber(db,guildId) {
    const n=db.prepare('SELECT last_case_number FROM ordieu_guild_counters WHERE guild_id=?').get(guildId).last_case_number;
    if(!Number.isSafeInteger(n)||n>=Number.MAX_SAFE_INTEGER)throw new RangeError('Guild case number exhausted');
    db.prepare('UPDATE ordieu_guild_counters SET last_case_number=? WHERE guild_id=?').run(n+1,guildId);return n+1;
}
export function insertCase(db,c,local,global,legacy=null) {
    db.prepare('INSERT INTO ordieu_cases VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(c.caseId,c.guildId,local,global,c.username,c.reason,c.status,JSON.stringify(c.subjectUserIds),JSON.stringify(c.assignedModeratorIds),legacy?.reference??null,legacy?.number??null);
}
const getRow=(db,id,n)=>db.prepare('SELECT * FROM ordieu_cases WHERE guild_id=? AND case_number=?').get(id,n);
const entries=(db,id)=>db.prepare('SELECT entry FROM ordieu_events WHERE case_id=? ORDER BY case_sequence').all(id).map(r=>JSON.parse(r.entry));
function numberFor(ref,guild) {
    if(Number.isSafeInteger(ref)&&ref>0)return ref;
    if(typeof ref==='string'&&ref.startsWith(`${guild.token}-CASE-`))ref=ref.slice(guild.token.length+1);
    try{return decodeCaseNumber(ref);}catch{throw new ValidationError('Invalid or out-of-guild case reference');}
}
function restore(row,history,clock) {
    // Reuse the existing replay validator and audit clock logic without a global case number.
    const c={username:row.username,reason:row.reason,caseNumber:1,status:row.status,caseId:row.case_id,reference:legacyReference(1),guildId:row.guild_id,subjectUserIds:JSON.parse(row.subject_ids),assignedModeratorIds:JSON.parse(row.moderator_ids)};
    return CaseManager.fromSnapshot(seal({version:3,currentCase:1,cases:[c],history:[[1,history]]}),{strict:true,requireActor:true,clock});
}
export class GuildCaseService {
    #storage; #guard; #clock; #onCommitted;
    constructor(storage,guard,{clock,onCommitted}) {this.#storage=storage;this.#guard=guard;this.#clock=clock;this.#onCommitted=onCommitted;}
    forGuild(guild) {return Object.freeze({
        create:(ctx,input,options)=>this.create(guild,ctx,input,options), close:(ctx,ref)=>this.mutate(guild,ctx,ref,'closeCase'), reopen:(ctx,ref)=>this.mutate(guild,ctx,ref,'reopenCase'), updateReason:(ctx,ref,reason)=>this.mutate(guild,ctx,ref,'updateCaseReason',reason),
        page:(ctx,options)=>this.page(guild,ctx,options), events:(ctx,options)=>this.events(guild,ctx,options),
        get:(ctx,ref)=>this.get(guild,ctx,ref), getById:(ctx,id)=>this.getById(guild,ctx,id), list:(ctx,filter)=>this.list(guild,ctx,filter), statistics:ctx=>this.statistics(guild,ctx), history:(ctx,ref)=>this.history(guild,ctx,ref)
    });}
    #notify(action,payload) {if(this.#onCommitted)try{Promise.resolve(this.#onCommitted(action,structuredClone(payload))).catch(()=>process.emitWarning('Ordieu committed listener failed'));}catch{process.emitWarning('Ordieu committed listener failed');}}
    async create(guild,context,input,options={}) {
        if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>k!=='idempotencyKey'))throw new ValidationError('Invalid create options');
        const key=options.idempotencyKey;
        if(key!==undefined&&(typeof key!=='string'||!key.trim()||key.length>200))throw new ValidationError('Invalid idempotency key');
        input=structuredClone(input); if(!input||typeof input!=='object'||Array.isArray(input))throw new ValidationError('Case input required');
        if(input.identity!==undefined&&(!input.identity||typeof input.identity!=='object'||Array.isArray(input.identity)))throw new ValidationError('Invalid case identity');
        if(['actor','actorId','actorType','guildId','caseId','caseNumber','reference'].some(k=>Object.hasOwn(input,k))||input.identity&&['guildId','actor','actorId','actorType'].some(k=>Object.hasOwn(input.identity,k)))throw new ValidationError('Case identity and actor are assigned by Ordieu');
        const actor=await this.#guard(context,'case.create',guild.id,input);
        const result=this.#storage.write(db=>{
            const active=requireGuild(db,guild.id);
            const identity=normalizeIdentity({...input.identity,subjectUserIds:input.subjectUserIds??input.identity?.subjectUserIds,assignedModeratorIds:input.assignedModeratorIds??input.identity?.assignedModeratorIds,guildId:active.id});
            if(typeof input.username!=='string'||typeof input.reason!=='string')throw new ValidationError('Username and reason must be strings');
            const fingerprint=key===undefined?null:seal({username:input.username??null,reason:input.reason??null,identity}).integrity;
            const scope=[active.id,actor.actorType,actor.actorId,key];
            if(key!==undefined){const prior=db.prepare('SELECT fingerprint,result FROM ordieu_idempotency WHERE guild_id=? AND actor_type=? AND actor_id=? AND request_key=?').get(...scope);if(prior){if(prior.fingerprint!==fingerprint)throw new ValidationError('Idempotency key reused with different case input');return {case:JSON.parse(prior.result),replayed:true};}}
            const manager=new CaseManager({strict:true,requireActor:true,clock:this.#clock});
            const c=manager.createCase(input.username,input.reason,actor,identity);
            const local=allocateCaseNumber(db,active.id),global=nextSequence(db,'created');
            insertCase(db,c,local,global);
            const entry=manager.getCaseHistory(1)[0]; const telemetry=appendEvent(db,c.caseId,entry,global);
            const record=publicCase(getRow(db,active.id,local),active);
            if(key!==undefined)db.prepare('INSERT INTO ordieu_idempotency VALUES (?,?,?,?,?,?)').run(...scope,fingerprint,JSON.stringify(record));
            return {case:record,entry,telemetry};
        });
        if(!result.replayed)this.#notify('caseCreated',result);return result.case;
    }
    async mutate(guild,context,ref,method,reason) {
        const n=numberFor(ref,guild); const action={closeCase:'close',reopenCase:'reopen',updateCaseReason:'updateReason'}[method];
        if(!action)throw new ValidationError('Unsupported case mutation');
        const actor=await this.#guard(context,`case.${action}`,guild.id,{caseNumber:n,reason});
        const result=this.#storage.write(db=>{
            const active=requireGuild(db,guild.id),row=getRow(db,active.id,n); if(!row)throw new CaseNotFoundError(n);
            const manager=restore(row,entries(db,row.case_id),this.#clock);
            const changed=method==='updateCaseReason'?manager[method](1,reason,actor):manager[method](1,actor);
            if(!changed)return false;
            const c=manager.getCase(1),entry=manager.getCaseHistory(1).at(-1);
            db.prepare('UPDATE ordieu_cases SET reason=?,status=? WHERE guild_id=? AND case_number=?').run(c.reason,c.status,active.id,n);
            const telemetry=appendEvent(db,c.caseId,entry);
            return {case:publicCase(getRow(db,active.id,n),active),entry,telemetry};
        });
        if(result)this.#notify({close:'caseClosed',reopen:'caseReopened',updateReason:'caseReasonUpdated'}[action],result);
        return Boolean(result);
    }
    async get(guild,context,ref) {const n=numberFor(ref,guild);await this.#guard(context,'case.get',guild.id,{caseNumber:n});return this.#storage.read(db=>publicCase(getRow(db,guild.id,n),requireGuild(db,guild.id)));}
    async getById(guild,context,id) {if(!validCaseId(id))throw new ValidationError('Invalid case UUID');await this.#guard(context,'case.get',guild.id,{caseId:id});return this.#storage.read(db=>publicCase(db.prepare('SELECT * FROM ordieu_cases WHERE guild_id=? AND case_id=?').get(guild.id,id),requireGuild(db,guild.id)));}
    async list(guild,context,filter={}) {
        filter=structuredClone(filter);if(!filter||typeof filter!=='object'||Array.isArray(filter)||Object.keys(filter).some(k=>!['status','username','reason','subjectUserId'].includes(k))||filter.status!==undefined&&!['open','closed'].includes(filter.status))throw new ValidationError('Invalid case filter');
        await this.#guard(context,'case.list',guild.id,filter);return this.#storage.read(db=>{const active=requireGuild(db,guild.id);return db.prepare('SELECT * FROM ordieu_cases WHERE guild_id=? ORDER BY case_number').all(active.id).map(r=>publicCase(r,active)).filter(c=>Object.entries(filter).every(([k,v])=>k==='subjectUserId'?c.subjectUserIds.includes(v):c[k]===v));});
    }
    async page(guild,context,options={}) {
        const {after,limit,filter}=pageOptions(options,true);
        await this.#guard(context,'case.list',guild.id,{...filter,after,limit});
        return this.#storage.read(db=>{
            const active=requireGuild(db,guild.id), clauses=['guild_id=?','case_number>?'], params=[active.id,after];
            for(const [k,v] of Object.entries(filter)) {
                if(k==='subjectUserId')clauses.push('EXISTS (SELECT 1 FROM json_each(subject_ids) WHERE value=?)');
                else clauses.push(`${k}=?`); // validated fixed column names
                params.push(v);
            }
            const rows=db.prepare(`SELECT * FROM ordieu_cases WHERE ${clauses.join(' AND ')} ORDER BY case_number LIMIT ?`).all(...params,limit+1);
            const more=rows.length>limit, items=rows.slice(0,limit).map(r=>publicCase(r,active));
            return {items,nextCursor:items.at(-1)?.caseNumber??after,hasMore:more};
        });
    }
    async events(guild,context,options={}) {
        const {after,limit}=pageOptions(options,false);
        await this.#guard(context,'case.events',guild.id,{after,limit});
        return this.#storage.read(db=>{
            const active=requireGuild(db,guild.id);
            const rows=db.prepare('WITH scoped AS (SELECT e.*,c.case_number,row_number() OVER (ORDER BY global_event_number) AS guild_cursor FROM ordieu_events e JOIN ordieu_cases c USING(case_id) WHERE c.guild_id=?) SELECT * FROM scoped WHERE guild_cursor>? ORDER BY guild_cursor LIMIT ?').all(active.id,after,limit+1);
            const names={created:'case.created',closed:'case.closed',reopened:'case.reopened',reasonUpdated:'case.reasonUpdated'};
            const items=rows.slice(0,limit).map(r=>({type:names[r.action],caseId:r.case_id,guildId:active.id,caseNumber:r.case_number,reference:caseReference(r.case_number),qualifiedReference:qualifiedCaseReference(active,r.case_number),entry:JSON.parse(r.entry),cursor:r.guild_cursor}));
            return {items,nextCursor:items.at(-1)?.cursor??after,hasMore:rows.length>limit};
        });
    }
    async statistics(guild,context) {await this.#guard(context,'case.statistics',guild.id,{});return this.#storage.read(db=>{requireGuild(db,guild.id);const {total,open}=db.prepare("SELECT count(*) total,coalesce(sum(status='open'),0) open FROM ordieu_cases WHERE guild_id=?").get(guild.id);return {total,open,closed:total-open};});}
    async history(guild,context,ref) {const n=numberFor(ref,guild);await this.#guard(context,'case.history',guild.id,{caseNumber:n});return this.#storage.read(db=>{requireGuild(db,guild.id);const row=getRow(db,guild.id,n);return row?entries(db,row.case_id):undefined;});}
    async export(guild,context) {await this.#guard(context,'guild.export',guild.id,{});return this.#storage.read(db=>{const active=requireGuild(db,guild.id);const cases=db.prepare('SELECT * FROM ordieu_cases WHERE guild_id=? ORDER BY case_number').all(active.id).map(r=>({...publicCase(r,active),history:entries(db,r.case_id)}));return seal({version:1,guild:active,cases});});}
}

function pageOptions(options,withFilter) {
    options=structuredClone(options);
    if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!['after','limit',...(withFilter?['filter']:[])].includes(k)))throw new ValidationError('Invalid page options');
    const {after=0,limit=100,filter={}}=options;
    if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw new ValidationError('Invalid page cursor or limit');
    if(!filter||typeof filter!=='object'||Array.isArray(filter)||Object.entries(filter).some(([k,v])=>!['status','username','reason','subjectUserId'].includes(k)||typeof v!=='string'||k==='status'&&!['open','closed'].includes(v)))throw new ValidationError('Invalid page filter');
    return {after,limit,filter};
}
