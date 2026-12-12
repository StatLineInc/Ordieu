import { userInfo } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { Ordieu } from './ordieu.js';
import { migrateLegacy } from './storage/guildMigration.js';
import { validateToken, TOKEN_CAPACITY } from './guilds/token.js';
import { caseReference, decodeCaseNumber } from './cases/reference.js';
const help=`Local Ordieu commands (OS-level trusted operator):
  release | adopt-dev5 (explicit in-place store upgrade; back up first)
  guild register <id> <name> [token]
  guild official <id> <name>
  guild list | guild show <id> | guild token <token>
  guild rename <id> <name> | guild retire <id>
  phase show | phase public
  token validate <token> | token reserve <token> <reason>
  case <guild-id> create <username> <reason> [identity-json]
  case <guild-id> get|close|reopen|history <reference>
  case <guild-id> uuid <case-uuid>
  case <guild-id> reason <reference> <new-reason>
  case <guild-id> list [filter-json] | stats
  export <guild-id> [new-json-path]
  telemetry counters | events [after] [limit]
  reference encode <number> | decode <reference>
  migrate <sqlite|json> <legacy-source> <mapping-json>
  shell (interactive JSON-array commands) | help
Example: node app.js --local data/ordieu.sqlite guild register 123 "Major League Esports" MLE`;
const print=value=>console.log(JSON.stringify(value??null,null,2));
function requireArgs(args,min,max=min) {if(args.length<min||args.length>max||args.some(v=>typeof v!=='string'||!v.trim()))throw new Error('Invalid arguments; run local help');}
function integer(s){if(!/^\d+$/.test(s)||!Number.isSafeInteger(Number(s)))throw new Error('Expected a safe integer');return Number(s);}
export async function runLocal(database,args) {
    const [group,command,...rest]=args;
    if(!group||group==='help'){console.log(help);return;}
    if(group==='migrate') {requireArgs(args,4);print(await migrateLegacy({destination:database,format:command,source:rest[0],mapping:JSON.parse(await readFile(rest[1],'utf8')),auditKey:process.env.ORDIEU_AUDIT_KEY,sourceAuditKey:process.env.ORDIEU_SOURCE_AUDIT_KEY,allowLegacyUnsigned:process.env.ORDIEU_ALLOW_LEGACY_UNSIGNED==='1'}));return;}
    if(group==='reference') {requireArgs(args,3);if(command==='encode')print(caseReference(integer(rest[0])));else if(command==='decode')print(decodeCaseNumber(rest[0]));else throw new Error('Unknown reference command');return;}
    const context=Object.freeze({operator:userInfo().username});
    // Local CLI explicitly trusts the operating-system account, never claims Discord authentication.
    if(group==='adopt-dev5')requireArgs(args,1);
    const ordieu=new Ordieu({database,adoptDev5:group==='adopt-dev5',auditKey:process.env.ORDIEU_AUDIT_KEY,authenticate:ctx=>({actorId:`local:${ctx.operator}`,actorType:'user'}),authorize:()=>true});
    if(group==='adopt-dev5'){try{print(ordieu.release);}finally{ordieu.close();}return;}
    async function execute(parts) {
        const [group,cmd,...a]=parts;
        const g=async id=>{const guild=await ordieu.guilds.get(id);if(!guild)throw new Error('Guild not found');return guild;};
        const handlers={
            release:async()=>{requireArgs(parts,1);return ordieu.release;},
            guild:async()=>{switch(cmd){
                case 'register':requireArgs(a,2,3);return ordieu.guilds.register(context,{id:a[0],name:a[1],requestedToken:a[2]});
                case 'official':requireArgs(a,2);return ordieu.guilds.register(context,{id:a[0],name:a[1],official:true});
                case 'list':requireArgs(a,0);return ordieu.guilds.list(context);
                case 'show':requireArgs(a,1);return g(a[0]);
                case 'token':requireArgs(a,1);return ordieu.guilds.getByToken(a[0]);
                case 'rename':requireArgs(a,2);return ordieu.guilds.rename(context,a[0],a[1]);
                case 'retire':requireArgs(a,1);return ordieu.guilds.retire(context,a[0]);
            }},
            phase:async()=>{requireArgs(a,0);if(cmd==='show')return ordieu.guilds.phase(context);if(cmd==='public')return ordieu.guilds.openPublicAccess(context);},
            token:async()=>{if(cmd==='validate'){requireArgs(a,1);const length=await ordieu.guilds.phase(context)==='early'?3:4;return {...validateToken(a[0],{length}),capacity:TOKEN_CAPACITY[length],note:'Structural and ORD reservation only; not live availability'};}if(cmd==='reserve'){requireArgs(a,2);return ordieu.guilds.reserveToken(context,a[0],a[1]);}},
            case:async()=>{const guild=await g(cmd),[op,...v]=a;switch(op){
                case 'create':requireArgs(v,2,3);return guild.cases.create(context,{username:v[0],reason:v[1],identity:v[2]?JSON.parse(v[2]):undefined});
                case 'get':case 'close':case 'reopen':case 'history':requireArgs(v,1);return guild.cases[op](context,v[0]);
                case 'uuid':requireArgs(v,1);return guild.cases.getById(context,v[0]);
                case 'reason':requireArgs(v,2);return guild.cases.updateReason(context,v[0],v[1]);
                case 'list':requireArgs(v,0,1);return guild.cases.list(context,v[0]?JSON.parse(v[0]):{});
                case 'stats':requireArgs(v,0);return guild.cases.statistics(context);
            }},
            export:async()=>{requireArgs([cmd,...a],1,2);const data=await (await g(cmd)).data.export(context);if(a[0]){await writeFile(a[0],JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});return {written:a[0],cases:data.cases.length};}return data;},
            telemetry:async()=>{if(cmd==='counters'){requireArgs(a,0);return ordieu.telemetry.counters(context);}if(cmd==='events'){requireArgs(a,0,2);return ordieu.telemetry.events(context,{after:a[0]===undefined?0:integer(a[0]),limit:a[1]===undefined?100:integer(a[1])});}},
            help:async()=>{console.log(help);return null;}
        };
        if(!Object.hasOwn(handlers,group))throw new Error('Unknown command; run local help');
        const result=await handlers[group]();
        if(result===undefined && !(group==='case'&&['get','history','uuid'].includes(a[0]))&&!(group==='guild'&&cmd==='token'))throw new Error('Unknown command; run local help');
        return result;
    }
    try {
        if(group==='shell') {requireArgs(args,1);const rl=createInterface({input:process.stdin,output:process.stdout,terminal:process.stdin.isTTY});console.log('Ordieu local shell. Enter JSON arrays, e.g. ["guild","list"]. Type exit to quit.');try{for await(const line of rl){if(line.trim()==='exit')break;if(!line.trim())continue;try{const parts=JSON.parse(line);if(!Array.isArray(parts)||parts.some(p=>typeof p!=='string'))throw new Error('Expected JSON string array');print(await execute(parts));}catch(e){console.error(`${e.name}: ${e.message}`);}}}finally{rl.close();}}
        else print(await execute(args));
    }finally{ordieu.close();}
}
