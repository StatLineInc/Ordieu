import { Guild } from './guild.js';
import { allocateToken, isValidToken } from './token.js';
import { ValidationError } from '../cases/errors.js';
import { validText } from '../cases/audit.js';
export function guildIdentity(row) {
    if(!row) return undefined;
    return {id:row.guild_id,name:row.name,token:row.token,registeredAt:row.registered_at,allocationStrategy:row.strategy,retiredAt:row.retired_at};
}
export function requireGuild(db,id) {
    const row=db.prepare('SELECT * FROM ordieu_guilds WHERE guild_id=?').get(id);
    if(!row || row.retired_at!==null) throw new ValidationError('Guild not registered or retired');
    return guildIdentity(row);
}
export function insertGuild(db,input,now) {
    if(!input||typeof input!=='object'||Array.isArray(input))throw new ValidationError('Guild input required');
    const {id,name,requestedToken,official=false}=input;
    if(typeof official!=='boolean')throw new ValidationError('Official must be a boolean');
    if(!validText(id)||!validText(name)||name.length>200||id.length>200) throw new ValidationError('Guild id and name required (maximum 200 characters)');
    if(db.prepare('SELECT 1 FROM ordieu_guilds WHERE guild_id=?').get(id)) throw new ValidationError('Guild ID already registered');
    const length=db.prepare('SELECT phase FROM ordieu_meta WHERE id=1').get().phase==='early'?3:4;
    const unavailable=db.prepare('SELECT token FROM ordieu_guilds UNION SELECT token FROM ordieu_reserved_tokens').all().map(r=>r.token);
    let result;
    if(official) {
        if(db.prepare("SELECT 1 FROM ordieu_guilds WHERE token='ORD'").get()) throw new ValidationError('Official guild already registered');
        if(requestedToken!==undefined&&requestedToken!=='ORD') throw new ValidationError('Official token must be ORD');
        result={token:'ORD',strategy:'official'};
    } else result=allocateToken({name,requestedToken,length,unavailable});
    db.prepare('INSERT INTO ordieu_guilds VALUES (?,?,?,?,?,NULL)').run(id,name,result.token,now,result.strategy);
    db.prepare('INSERT INTO ordieu_guild_counters VALUES (?,0)').run(id);
    return requireGuild(db,id);
}
export class GuildManager {
    #storage; #guard; #services; #clock;
    constructor(storage,guard,services,clock) {this.#storage=storage;this.#guard=guard;this.#services=services;this.#clock=clock;}
    #handle(row) { return row?new Guild(row,this.#services):undefined; }
    async register(context,input) {
        input=structuredClone(input); await this.#guard(context,'guild.register',null,input);
        return this.#handle(this.#storage.write(db=>insertGuild(db,input,this.#clock().toISOString())));
    }
    // Handle lookup exposes registry metadata only to the trusted local process. All case operations authorize separately.
    async get(id) {return this.#handle(this.#storage.read(db=>guildIdentity(db.prepare('SELECT * FROM ordieu_guilds WHERE guild_id=? AND retired_at IS NULL').get(id))));}
    async getByToken(token) {return this.#handle(this.#storage.read(db=>guildIdentity(db.prepare('SELECT * FROM ordieu_guilds WHERE token=? AND retired_at IS NULL').get(token))));}
    async list(context) {await this.#guard(context,'guild.list',null,{});return this.#storage.read(db=>db.prepare('SELECT * FROM ordieu_guilds ORDER BY guild_id').all().map(guildIdentity));}
    async rename(context,id,name) {await this.#guard(context,'guild.rename',id,{name});if(!validText(name)||name.length>200)throw new ValidationError('Invalid guild name');return this.#handle(this.#storage.write(db=>{requireGuild(db,id);db.prepare('UPDATE ordieu_guilds SET name=? WHERE guild_id=?').run(name,id);return requireGuild(db,id);}));}
    async retire(context,id) {await this.#guard(context,'guild.retire',id,{});return this.#storage.write(db=>{const g=requireGuild(db,id);if(g.token==='ORD')throw new ValidationError('Official guild cannot be retired');db.prepare('UPDATE ordieu_guilds SET retired_at=? WHERE guild_id=?').run(this.#clock().toISOString(),id);return true;});}
    async reserveToken(context,token,reason) {await this.#guard(context,'token.reserve',null,{token,reason});if(!isValidToken(token)||!validText(reason))throw new ValidationError('Invalid token or reservation reason');return this.#storage.write(db=>{if(db.prepare('SELECT 1 FROM ordieu_guilds WHERE token=? UNION SELECT 1 FROM ordieu_reserved_tokens WHERE token=?').get(token,token))throw new ValidationError('Token already assigned or reserved');db.prepare('INSERT INTO ordieu_reserved_tokens VALUES (?,?)').run(token,reason);return true;});}
    async openPublicAccess(context) {await this.#guard(context,'guild.publicAccess',null,{});return this.#storage.write(db=>{db.prepare("UPDATE ordieu_meta SET phase='public' WHERE id=1").run();return 'public';});}
    async phase(context) {await this.#guard(context,'guild.phase',null,{});return this.#storage.read(db=>db.prepare('SELECT phase FROM ordieu_meta WHERE id=1').get().phase);}
}
