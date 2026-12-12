import type {ActorType,Adapters,Ordieu} from '../index.js';
export function createTestSDK(options?:{clock?:()=>Date;authorize?:Adapters<object>['authorize']}):{readonly ordieu:Ordieu<object>;context(actorId?:string,actorType?:ActorType):object;close():void};
