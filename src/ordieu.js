import { RELEASE, assertRelease } from './versioning/index.js';
import { createEvents } from './sdk/events.js';
import { GuildSQLiteStorage } from './storage/guildSQLiteStorage.js';
import { GuildManager } from './guilds/guildManager.js';
import { GuildCaseService } from './cases/guildCaseService.js';
import { normalizeActor } from './cases/audit.js';
import { ValidationError } from './cases/errors.js';

/** Application root. Authentication and authorization are trusted host adapters. */
export class Ordieu {
    #storage; #events;
    constructor({ database=':memory:', authenticate, authorize, auditKey, clock=()=>new Date(), onCommitted, release=RELEASE.id, adoptDev5=false }={}) {
        if(typeof authenticate!=='function'||typeof authorize!=='function'||typeof clock!=='function'||onCommitted!==undefined&&typeof onCommitted!=='function')throw new TypeError('authenticate and authorize adapters are required; invalid clock or listener');
        assertRelease(release);
        this.#storage=new GuildSQLiteStorage(database,{auditKey,adoptDev5});
        this.release=RELEASE;
        this.#events=createEvents(); this.events=this.#events.facade;
        const guard=async(context,action,guildId,input)=>{
            const actor=normalizeActor(await authenticate(context),true);
            if(await authorize({context,actor:structuredClone(actor),action,guildId,input:structuredClone(input)})!==true)throw new ValidationError('Operation not authorized');
            return actor;
        };
        const cases=new GuildCaseService(this.#storage,guard,{clock,onCommitted:(action,payload)=>{this.#events.emit(action,payload);return onCommitted?.(action,payload);}});
        this.guilds=new GuildManager(this.#storage,guard,{cases},clock);
        this.telemetry=Object.freeze({
            counters:async context=>{await guard(context,'telemetry.read',null,{});return this.#storage.read(db=>Object.fromEntries(db.prepare('SELECT name,value FROM ordieu_global_counters ORDER BY name').all().map(r=>[r.name,r.value])));},
            events:async(context,{after=0,limit=100}={})=>{if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>10000)throw new ValidationError('Invalid event page');await guard(context,'telemetry.read',null,{after,limit});return this.#storage.read(db=>db.prepare('SELECT e.*,c.guild_id,c.case_number,c.global_creation_number,g.token FROM ordieu_events e JOIN ordieu_cases c USING(case_id) JOIN ordieu_guilds g USING(guild_id) WHERE global_event_number>? ORDER BY global_event_number LIMIT ?').all(after,limit).map(({entry,...r})=>({...r,entry:JSON.parse(entry)})));}
        });
        Object.freeze(this);
    }
    close(){this.#events.close();this.#storage.close();}
}
