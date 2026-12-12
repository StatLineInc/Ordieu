import { Ordieu } from '../ordieu.js';
/** In-memory, identity-by-object test harness. Not a production authentication provider. */
export function createTestSDK({clock,authorize=()=>true}={}) {
    const identities=new WeakMap();
    const context=(actorId='test-user',actorType='user')=>{const token=Object.freeze({});identities.set(token,{actorId,actorType});return token;};
    const ordieu=new Ordieu({clock,authenticate:ctx=>identities.get(ctx),authorize});
    return Object.freeze({ordieu,context,close:()=>ordieu.close()});
}
