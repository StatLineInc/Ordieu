import { readFile, stat, link, unlink, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CaseManager } from '../cases/caseManager.js';
import { SQLiteStorage } from './sqliteStorage.js';
import { GuildSQLiteStorage } from './guildSQLiteStorage.js';
import { insertGuild } from '../guilds/guildManager.js';
import { allocateCaseNumber, appendEvent, insertCase } from '../cases/guildCaseService.js';
import { nextSequence } from '../telemetry/sequence.js';
import { ValidationError } from '../cases/errors.js';

/** Copy verified dev.4 data; no automatic guild assignment and no source writes. */
export async function migrateLegacy({source,destination,format='sqlite',mapping,auditKey,sourceAuditKey,allowLegacyUnsigned=false,clock=()=>new Date()}) {
    if(!['sqlite','json'].includes(format)||resolve(source)===resolve(destination))throw new ValidationError('Migration requires distinct source and destination paths and sqlite or json format');
    if(!(await stat(source)).isFile())throw new ValidationError('Legacy source must be a file');
    mapping=structuredClone(mapping);
    if(!mapping||!Array.isArray(mapping.guilds)||!mapping.assignments||typeof mapping.assignments!=='object'||Array.isArray(mapping.assignments))throw new ValidationError('Mapping requires guilds array and assignments object');
    const options={auditKey:sourceAuditKey,allowLegacyUnsigned};
    const manager=format==='sqlite'?await new SQLiteStorage(source,options).load({strict:true}):CaseManager.fromSnapshot(JSON.parse(await readFile(source,'utf8')),options);
    const snapshot=manager.toSnapshot();
    const guildIds=new Set(mapping.guilds.map(g=>g.id));
    if(guildIds.size!==mapping.guilds.length)throw new ValidationError('Duplicate guild mapping');
    for(const key of Object.keys(mapping.assignments))if(!snapshot.cases.some(c=>String(c.caseNumber)===key))throw new ValidationError(`Unknown legacy case assignment: ${key}`);
    const assigned=snapshot.cases.map(c=>{
        const explicit=Object.hasOwn(mapping.assignments,c.caseNumber)?mapping.assignments[c.caseNumber]:undefined;
        if(c.guildId!==null&&explicit!==undefined&&explicit!==c.guildId)throw new ValidationError(`Cannot change authoritative guild ID of legacy case ${c.caseNumber}`);
        const id=explicit??c.guildId;
        if(!guildIds.has(id)||id===null||id===undefined)throw new ValidationError(`Explicit guild mapping required for legacy case ${c.caseNumber}`);
        return {...c,guildId:id};
    });
    const dest=resolve(destination);await mkdir(dirname(dest),{recursive:true});
    const temp=`${dest}.${randomUUID()}.migration`;let store;
    try {
        store=new GuildSQLiteStorage(temp,{auditKey,createOnly:true});
        const report=store.write(db=>{
            for(const g of mapping.guilds)insertGuild(db,g,clock().toISOString());
            const records=[];
            for(const c of assigned) {
                const number=allocateCaseNumber(db,c.guildId),global=nextSequence(db,'created');
                insertCase(db,c,number,global,{reference:c.reference,number:c.caseNumber});
                records.push({legacyCaseNumber:c.caseNumber,legacyReference:c.reference,caseId:c.caseId,guildId:c.guildId,caseNumber:number,globalCreationNumber:global});
            }
            // Old snapshots recorded per-case order, not global mutation order. Reconstruct a
            // deterministic topological order from timestamps, creation order, and case history.
            const pending=snapshot.history.map(([number,history],i)=>({number,history,index:0,caseId:assigned[i].caseId}));
            let nextCreation=1,events=0;
            while(true) {
                let best;
                for(const p of pending) {
                    const entry=p.history[p.index]; if(!entry||p.index===0&&p.number!==nextCreation)continue;
                    if(!best||entry.timestamp<best.history[best.index].timestamp||entry.timestamp===best.history[best.index].timestamp&&p.number<best.number)best=p;
                }
                if(!best)break;
                const entry=best.history[best.index++];
                if(entry.type==='created') {appendEvent(db,best.caseId,entry,nextCreation);nextCreation++;} else appendEvent(db,best.caseId,entry);
                events++;
            }
            if(events!==snapshot.history.reduce((n,[,h])=>n+h.length,0))throw new Error('Incomplete migration event reconstruction');
            return {guilds:mapping.guilds.length,cases:assigned.length,events,globalEventOrder:'reconstructed',records};
        });
        store.close();store=undefined;
        await link(temp,dest); // atomic publication; never overwrite any destination
        return report;
    } finally {store?.close();await unlink(temp).catch(()=>{});}
}
