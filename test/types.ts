import {openSDK,type Case,type AuthorizationContext} from 'ordieu/sdk';
import {DiscordAdapter,fromInteraction} from 'ordieu/discord';
import {createTestSDK} from 'ordieu/testing';
import {parseRelease} from 'ordieu/versioning';
type Context={guildId:string;userId:string};
const adapters=DiscordAdapter<Context>({resolveIdentity:c=>({userId:c.userId,guildId:c.guildId,roleIds:['moderator']}),moderatorRoles:['moderator']});
const o=openSDK({database:'local.sqlite',release:'dev.6',...adapters});
async function demo(c:Context){const g=await o.guilds.get(c.guildId);if(g){const record:Case=await g.cases.create(c,{username:'x',reason:'y'},{idempotencyKey:'req'});await g.cases.page(c,{after:record.caseNumber});const bound=await fromInteraction(o,c);await bound.cases.get(record.reference);}
// @ts-expect-error invalid action context
await o.guilds.list('not a context');
// @ts-expect-error wrong installed release
openSDK({database:'x',release:'v1@release',...adapters});
}
o.events.on('case.created',e=>e.case.qualifiedReference);createTestSDK().close();parseRelease('v1@release');
