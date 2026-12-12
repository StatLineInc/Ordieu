export class ReleaseError extends Error {constructor(message:string)}
export const RELEASE:Readonly<{id:'dev.6';channel:'development';contract:'dev.6';packageVersion:'0.1.0-dev.6';storeSchema:3;predecessor:'dev.5'}>;
export type DropKind='release'|'fix'|'hot'|'polish'|'harden'|'compat'|'lock';
export const DROP_CLASSES:Readonly<Record<DropKind,string>>;
export interface DevelopmentRelease {readonly id:string;readonly channel:'development';readonly development:number}
export interface GenerationRelease {readonly id:string;readonly channel:'generation';readonly generation:number;readonly kind:DropKind;readonly drop:number;readonly revision:number|null}
export type ParsedRelease=DevelopmentRelease|GenerationRelease;
export interface History {readonly generation:number;readonly state:'primary'|'compat'|'locked';readonly latest:GenerationRelease;readonly history:readonly GenerationRelease[]}
export function parseRelease(id:string):ParsedRelease;
export function validateHistory(ids:readonly string[]):History;
export function validateCatalog(entries:readonly {from:string;history:readonly string[]}[]):readonly (History&{readonly from:string})[];
export function assertRelease(pin:string):typeof RELEASE;
export function planUpgrade(current:string,target:string):Readonly<{current:string;target:string;kind:'unchanged'|'optional-maintenance'|'unsupported-history'|'explicit-redevelopment';automatic:false}>;
