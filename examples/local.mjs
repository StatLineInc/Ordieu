import { Ordieu } from '../src/index.js';

// In-memory example only. Replace these local adapters with trusted host logic.
const admin = Object.freeze({ id: 'local-example-admin' });
const ordieu = new Ordieu({
    authenticate: context => context === admin ? { actorId: admin.id, actorType: 'user' } : undefined,
    authorize: ({ context }) => context === admin,
});
try {
    const a = await ordieu.guilds.register(admin, { id: 'demo-a', name: 'Major League Esports', requestedToken: 'MLE' });
    const b = await ordieu.guilds.register(admin, { id: 'demo-b', name: 'Elevate', requestedToken: 'EBA' });
    const first = await a.cases.create(admin, { username: 'amillo', reason: 'Spam' });
    const second = await b.cases.create(admin, { username: 'user2', reason: 'Harassment' });
    await a.cases.close(admin, first.reference);
    console.log(first.reference, first.qualifiedReference);
    console.log(second.reference, second.qualifiedReference);
    console.log(await a.cases.statistics(admin), await b.cases.statistics(admin));
    console.log(await ordieu.telemetry.counters(admin));
} finally { ordieu.close(); }
