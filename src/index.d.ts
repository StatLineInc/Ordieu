export type CaseStatus = 'open' | 'closed';
export type ActorType = 'user' | 'automation' | 'system';
export interface Actor { actorId: string; actorType: ActorType }
export interface CaseIdentity { subjectUserIds?: string[]; assignedModeratorIds?: string[] }
export interface CaseInput extends CaseIdentity { username: string; reason: string; identity?: CaseIdentity }
export interface Case extends Required<CaseIdentity> { caseId: string; guildId: string; caseNumber: number; reference: string; qualifiedReference: string; username: string; reason: string; status: CaseStatus; legacyReference?: string; legacyCaseNumber?: number }
export type CaseReference = string | number;
export interface GuildIdentity { id: string; name: string; token: string; registeredAt: string; allocationStrategy: string; retiredAt: string | null }
export interface GuildInput { id: string; name: string; requestedToken?: string; official?: boolean }
export type AuthorizationAction = 'guild.register'|'guild.list'|'guild.rename'|'guild.retire'|'guild.publicAccess'|'guild.phase'|'token.reserve'|'case.create'|'case.close'|'case.reopen'|'case.updateReason'|'case.get'|'case.list'|'case.statistics'|'case.history'|'case.events'|'guild.export'|'telemetry.read';
export interface AuthorizationContext<C> { context: C; actor: Actor; action: AuthorizationAction; guildId: string | null; input: Readonly<Record<string, unknown>> }
export type Awaitable<T> = T | PromiseLike<T>;
export interface Adapters<C> { authenticate(context: C): Awaitable<Actor | undefined>; authorize(request: AuthorizationContext<C>): Awaitable<boolean> }
export interface AuditBase { sequence: number; timestamp: string; observedTimestamp?:string; actorId: string | null; actorType: ActorType | 'unknown' | 'imported' }
export type AuditEvent = AuditBase & ({type:'created';username:string;reason:string;status:CaseStatus}|{type:'statusUpdated';previousStatus:CaseStatus;status:CaseStatus}|{type:'reasonUpdated';previousReason:string;reason:string});
export type EventName = 'case.created'|'case.closed'|'case.reopened'|'case.reasonUpdated';
export type LegacyEventName = 'caseCreated'|'caseClosed'|'caseReopened'|'caseReasonUpdated';
export type EventAction = 'created'|'closed'|'reopened'|'reasonUpdated';
export interface CommittedPayload { case: Case; entry: AuditEvent; telemetry: {globalEventNumber:number; action:EventAction; actionSequence:number} }
export type CommittedEvent = CommittedPayload & {type: EventName};
export interface ReplayEvent {type: EventName; caseId:string; guildId:string; caseNumber:number; reference:string; qualifiedReference:string; entry:AuditEvent; cursor:number}
export interface CaseFilter {status?:CaseStatus;username?:string;reason?:string;subjectUserId?:string}
export interface PageOptions {after?:number;limit?:number}
export interface CasePageOptions extends PageOptions {filter?:CaseFilter}
export interface Page<T> {items:T[];nextCursor:number;hasMore:boolean}
export interface CreateOptions {idempotencyKey?:string}
export interface Statistics {total:number;open:number;closed:number}
export interface GuildExport {version:1;guild:GuildIdentity;cases:(Case & {history:AuditEvent[]})[];integrity:string}
export interface CaseAPI<C> {
 create(context:C,input:CaseInput,options?:CreateOptions):Promise<Case>;
 get(context:C,ref:CaseReference):Promise<Case|undefined>; getById(context:C,id:string):Promise<Case|undefined>;
 list(context:C,filter?:CaseFilter):Promise<Case[]>; page(context:C,options?:CasePageOptions):Promise<Page<Case>>;
 events(context:C,options?:PageOptions):Promise<Page<ReplayEvent>>;
 close(context:C,ref:CaseReference):Promise<boolean>; reopen(context:C,ref:CaseReference):Promise<boolean>; updateReason(context:C,ref:CaseReference,reason:string):Promise<boolean>;
 history(context:C,ref:CaseReference):Promise<AuditEvent[]|undefined>; statistics(context:C):Promise<Statistics>;
}
export class Guild<C=unknown> implements GuildIdentity {private constructor();readonly id:string;readonly name:string;readonly token:string;readonly registeredAt:string;readonly allocationStrategy:string;readonly retiredAt:string|null;readonly cases:CaseAPI<C>;readonly data:{export(context:C):Promise<GuildExport>};toJSON():GuildIdentity}
export class GuildManager<C=unknown> {private constructor();register(context:C,input:GuildInput):Promise<Guild<C>>;get(id:string):Promise<Guild<C>|undefined>;getByToken(token:string):Promise<Guild<C>|undefined>;list(context:C):Promise<GuildIdentity[]>;rename(context:C,id:string,name:string):Promise<Guild<C>>;retire(context:C,id:string):Promise<boolean>;reserveToken(context:C,token:string,reason:string):Promise<boolean>;openPublicAccess(context:C):Promise<'public'>;phase(context:C):Promise<'early'|'public'>}
export interface TelemetryEvent {global_event_number:number;case_id:string;case_sequence:number;action:EventAction;action_sequence:number;entry:AuditEvent;guild_id:string;case_number:number;global_creation_number:number;token:string}
export interface OrdieuOptions<C> extends Adapters<C> {database?:string;release?:'dev.6';adoptDev5?:boolean;auditKey?:string|Uint8Array;clock?:()=>Date;onCommitted?:(name:LegacyEventName,payload:CommittedPayload)=>unknown}
export class Ordieu<C=unknown> {constructor(options:OrdieuOptions<C>);readonly release:typeof import('./versioning/index.js').RELEASE;readonly guilds:GuildManager<C>;readonly telemetry:{counters(context:C):Promise<Record<EventAction|'events',number>>;events(context:C,options?:PageOptions):Promise<TelemetryEvent[]>};readonly events:{on(name:EventName,listener:(event:CommittedEvent)=>unknown):()=>boolean};close():void}
export function openSDK<C>(options:OrdieuOptions<C>&{database:string;release:'dev.6'}):Ordieu<C>;
export const EVENT_NAMES:readonly EventName[];
export class ValidationError extends TypeError {} export class CaseNotFoundError extends Error {constructor(caseNumber:CaseReference);caseNumber:CaseReference} export class InvalidStatusError extends ValidationError {constructor(status:unknown)} export class StorageError extends Error {} export class StorageConflictError extends StorageError {}
export const statuses:Readonly<{open:'open';closed:'closed'}>;
export const TOKEN_CAPACITY:Readonly<{3:45630;4:1561950}>;
export function isValidToken(token:unknown,length?:3|4):boolean;
export function validateToken(token:unknown,options?:{length?:3|4;reserved?:string[];assigned?:string[]}):{structural:boolean;reserved:boolean;assigned:boolean;valid:boolean};
export function allocateToken(options:{name:string;requestedToken?:string;length?:3|4;unavailable?:string[]}):{token:string;strategy:string};
export function encodeCaseNumber(number:number):string;export function decodeCaseNumber(reference:string):number;export function caseReference(number:number):string;export function qualifiedCaseReference(guild:{token:string},number:number):string;
export interface LegacyCase extends Omit<Case,'guildId'|'qualifiedReference'|'legacyReference'|'legacyCaseNumber'> {guildId:string|null}
export interface LegacyIdentity extends CaseIdentity {guildId?:string|null}
export interface LegacyManagerOptions {strict?:boolean;requireActor?:boolean;actor?:Actor;clock?:()=>Date;deferEvents?:boolean}
export interface LegacySnapshot {version:3;currentCase:number;cases:LegacyCase[];history:[number,AuditEvent[]][];integrity:string;auditMac?:string}
export class CaseManager {constructor(options?:LegacyManagerOptions);createCase(username:string,reason:string,actor?:Actor,identity?:LegacyIdentity):LegacyCase;getCase(number:number):LegacyCase|undefined;getCases():LegacyCase[];updateCaseStatus(number:number,status:CaseStatus,actor?:Actor):boolean;closeCase(number:number,actor?:Actor):boolean;reopenCase(number:number,actor?:Actor):boolean;updateCaseReason(number:number,reason:string,actor?:Actor):boolean;getCasesByStatus(status:CaseStatus):LegacyCase[];getCasesByUsername(username:string):LegacyCase[];getCasesByReason(reason:string):LegacyCase[];getCaseById(id:string):LegacyCase|undefined;getCasesBySubject(id:string,guildId?:string):LegacyCase[];getCasesByGuild(guildId:string):LegacyCase[];getCaseNumbers():number[];getUniqueUsernames():string[];getCaseStatistics():Statistics;getCaseHistory(number:number):AuditEvent[]|undefined;toSnapshot():LegacySnapshot;static fromSnapshot(snapshot:unknown,options?:LegacyManagerOptions&StorageOptions):CaseManager;on(event:LegacyEventName,listener:(payload:{case:LegacyCase;entry:AuditEvent})=>unknown):this;off(event:LegacyEventName,listener:(payload:{case:LegacyCase;entry:AuditEvent})=>unknown):this}
export interface StorageOptions {auditKey?:string|Uint8Array;allowLegacyUnsigned?:boolean}
export class SnapshotStorage {constructor(key:string,options?:StorageOptions);load(options?:LegacyManagerOptions):Promise<CaseManager>;save(manager:CaseManager):Promise<void>}
export class CaseStorage extends SnapshotStorage {constructor(path:string,options?:StorageOptions&{lockTimeout?:number})}
export class SQLiteStorage extends SnapshotStorage {constructor(path:string,options?:StorageOptions)}
export type LegacyCommand = {action:'createCase';username:string;reason:string;identity?:LegacyIdentity}|{action:'closeCase'|'reopenCase';caseNumber:number}|{action:'updateCaseReason';caseNumber:number;reason:string};
export class CaseService<C=unknown> {constructor(storage:SnapshotStorage,options:{authenticate(context:C):Awaitable<Actor|undefined>;authorize(request:{context:C;actor:Actor;command:LegacyCommand;case:LegacyCase|undefined}):Awaitable<boolean>;onCommitted?:(name:LegacyEventName,payload:{case:LegacyCase;entry:AuditEvent})=>unknown});execute(context:C,input:LegacyCommand):Promise<LegacyCase|boolean>}
export function migrateLegacy(options:{source:string;destination:string;format?:'sqlite'|'json';mapping:{guilds:GuildInput[];assignments:Record<string,string>};auditKey?:string|Uint8Array;sourceAuditKey?:string|Uint8Array;allowLegacyUnsigned?:boolean;clock?:()=>Date}):Promise<{guilds:number;cases:number;events:number;globalEventOrder:'reconstructed';records:{legacyCaseNumber:number;legacyReference:string;caseId:string;guildId:string;caseNumber:number;globalCreationNumber:number}[]}>;
export * from './versioning/index.js';
export * from './sdk/discord.js';
export * from './sdk/testing.js';
