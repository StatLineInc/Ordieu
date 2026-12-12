import { ValidationError } from '../cases/errors.js';
/** Host resolver must verify interaction provenance and current guild membership. Never accept raw HTTP JSON. */
export function DiscordAdapter({resolveIdentity,moderatorRoles=[],administratorRoles=[],allowGlobal}={}) {
    if(typeof resolveIdentity!=='function'||!Array.isArray(moderatorRoles)||!Array.isArray(administratorRoles)||[...moderatorRoles,...administratorRoles].some(r=>typeof r!=='string'||!r.trim())||allowGlobal!==undefined&&typeof allowGlobal!=='function')throw new TypeError('Invalid Discord adapter options');
    const mods=new Set(moderatorRoles),admins=new Set(administratorRoles);
    const resolve=async context=>{
        const i=await resolveIdentity(context);
        if(!i||typeof i.userId!=='string'||!i.userId.trim()||typeof i.guildId!=='string'||!i.guildId.trim()||!Array.isArray(i.roleIds)||i.roleIds.some(r=>typeof r!=='string'))throw new ValidationError('Verified Discord guild identity required');
        return i;
    };
    return Object.freeze({
        authenticate:async context=>({actorId:(await resolve(context)).userId,actorType:'user'}),
        authorize:async request=>{
            const i=await resolve(request.context);
            if(i.userId!==request.actor.actorId)return false;
            if(request.guildId===null)return allowGlobal?await allowGlobal(request,i)===true:false;
            if(request.guildId!==i.guildId)return false;
            const admin=i.roleIds.some(r=>admins.has(r)), mod=i.roleIds.some(r=>mods.has(r));
            if(['guild.rename','guild.retire','guild.export'].includes(request.action))return admin;
            if(['case.create','case.close','case.reopen','case.updateReason','case.get','case.list','case.statistics','case.history','case.events'].includes(request.action))return admin||mod;
            return false;
        }
    });
}
/** Bind a verified host context to a guild; the normal guards still run on every operation. */
export async function fromInteraction(ordieu,interaction) {
    if(!interaction||typeof interaction.guildId!=='string')throw new ValidationError('Guild interaction required');
    const guild=await ordieu.guilds.get(interaction.guildId);
    if(!guild)throw new ValidationError('Guild not registered');
    const c=guild.cases;
    return Object.freeze({cases:Object.freeze({create:(input,options)=>c.create(interaction,input,options),get:ref=>c.get(interaction,ref),getById:id=>c.getById(interaction,id),list:filter=>c.list(interaction,filter),page:options=>c.page(interaction,options),events:options=>c.events(interaction,options),close:ref=>c.close(interaction,ref),reopen:ref=>c.reopen(interaction,ref),updateReason:(ref,reason)=>c.updateReason(interaction,ref,reason),history:ref=>c.history(interaction,ref),statistics:()=>c.statistics(interaction)}),data:Object.freeze({export:()=>guild.data.export(interaction)})});
}
