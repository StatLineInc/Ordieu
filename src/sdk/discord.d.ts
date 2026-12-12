import type {Adapters,Awaitable,AuthorizationContext,Ordieu,CaseAPI,GuildExport} from '../index.js';
export interface DiscordIdentity {userId:string;guildId:string;roleIds:string[]}
export function DiscordAdapter<C>(options:{resolveIdentity(context:C):Awaitable<DiscordIdentity|undefined>;moderatorRoles?:string[];administratorRoles?:string[];allowGlobal?:(request:AuthorizationContext<C>,identity:DiscordIdentity)=>Awaitable<boolean>}):Adapters<C>;
type Bound<F> = F extends (context:any,...args:infer A)=>infer R ? (...args:A)=>R : never;
export function fromInteraction<C extends {guildId:string}>(ordieu:Ordieu<C>,interaction:C):Promise<{readonly cases:{readonly [K in keyof CaseAPI<C>]:Bound<CaseAPI<C>[K]>};readonly data:{export():Promise<GuildExport>}}>;
