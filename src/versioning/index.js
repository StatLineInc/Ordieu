/** Ordieu release identities are independent of npm's transport version. */
export class ReleaseError extends Error { constructor(message) { super(message); this.name='ReleaseError'; } }
export const RELEASE = Object.freeze({ id:'dev.6', channel:'development', contract:'dev.6', packageVersion:'0.1.0-dev.6', storeSchema:3, predecessor:'dev.5' });
export const DROP_CLASSES = Object.freeze({release:'Opening generation',fix:'Corrections',hot:'Contract-preserving optimization',polish:'Functionally unchanged presentation',harden:'Typing, tooling and correctness',compat:'Legacy maintenance begins',lock:'Final drop; no further maintenance'});
const fail = message => { throw new ReleaseError(message); };
const positive = s => { const n=Number(s); if(!Number.isSafeInteger(n)||n<1)fail('Invalid release number'); return n; };
export function parseRelease(id) {
    if(typeof id!=='string')fail('Release identity must be a string');
    let m=/^dev\.([1-9]\d*)$/.exec(id);
    if(m&&m[0]===id)return Object.freeze({id,channel:'development',development:positive(m[1])});
    m=/^v([1-9]\d*)@(?:release|(?:(fix|hot|polish|harden)([1-9]\d*)|(compat|compatibility|lock))-drop([1-9]\d*))$/.exec(id);
    if(!m||m[0]!==id)fail(`Invalid release identity: ${id}`);
    const generation=positive(m[1]), kind=m[2]??(m[4]==='compatibility'?'compat':m[4])??'release', drop=m[5]?positive(m[5]):0, revision=m[3]?positive(m[3]):null;
    return Object.freeze({id:`v${generation}@${kind}${revision??''}${drop?`-drop${drop}`:''}`,channel:'generation',generation,kind,drop,revision});
}
/** Verify the full ordered history of one generation, not merely its latest label. */
export function validateHistory(ids) {
    if(!Array.isArray(ids)||!ids.length)fail('A complete generation history is required');
    const history=ids.map(parseRelease), first=history[0], counts=new Map(); let state='primary';
    if(first.channel!=='generation'||first.kind!=='release')fail('History must begin with a generation release');
    for(const [i,r] of history.entries()) {
        if(r.channel!=='generation'||r.generation!==first.generation||r.drop!==i)fail('Drops must be consecutive, cumulative and within one generation');
        if(state==='locked')fail('A locked generation cannot receive drops');
        if(r.kind==='compat'){if(state!=='primary')fail('Compatibility already declared');state='compat';}
        if(r.kind==='lock'){if(state!=='compat')fail('Enter compatibility before locking');state='locked';}
        if(r.revision!==null){const n=(counts.get(r.kind)??0)+1;if(r.revision!==n)fail('Classification revisions must be consecutive');counts.set(r.kind,n);}
    }
    return Object.freeze({generation:first.generation,state,latest:history.at(-1),history:Object.freeze(history)});
}
/** Validate a published multi-generation catalog; future releases are supplied by the caller. */
export function validateCatalog(entries) {
    if(!Array.isArray(entries)||!entries.length)fail('Generation catalog required');
    const catalog=entries.map(e=>{const h=validateHistory(e.history);const from=parseRelease(e.from);if(from.channel!=='development')fail('Opening generation must originate from a development release');return Object.freeze({...h,from:from.id});});
    for(const [i,h] of catalog.entries()){
        if(h.generation!==i+1)fail('Catalog must start at v1 and be consecutive');
        const age=catalog.length-i-1, expected=age===0?'primary':age===1?'compat':'locked';
        if(h.state!==expected)fail(`v${h.generation} must be ${expected}`);
    }
    return Object.freeze(catalog);
}
export function assertRelease(pin) { if(pin!==RELEASE.id)fail(`Expected ${String(pin)}, installed ${RELEASE.id}; install the exact intended artifact`); return RELEASE; }
export function planUpgrade(current,target) {
    const a=parseRelease(current),b=parseRelease(target);
    const same=a.id===b.id;
    const within=a.channel==='generation'&&b.channel==='generation'&&a.generation===b.generation;
    const kind=same?'unchanged':within?(b.drop>a.drop&&a.kind!=='lock'?'optional-maintenance':'unsupported-history'):'explicit-redevelopment';
    return Object.freeze({current:a.id,target:b.id,kind,automatic:false});
}
