/** A scoped handle, not an authorization credential. */
export class Guild {
    constructor(identity, services) {
        Object.assign(this,identity);
        this.cases=services.cases.forGuild(this);
        this.data=Object.freeze({export:context=>services.cases.export(this,context)});
        Object.freeze(this);
    }
    toJSON() { const {cases,data,...identity}=this; return identity; }
}
