# Ordieu SDK — dev.6

The SDK is a first-class public surface of the local engine, not a separate network service. Node.js 22.13+; ESM; zero runtime dependencies. TypeScript declarations are shipped with each entry point. Install the exact archive:

```sh
npm install --save-exact ./ordieu-0.1.0-dev.6.tgz
```

| Import | Purpose |
| --- | --- |
| `ordieu` | Full engine, SDK and legacy API |
| `ordieu/sdk` | `openSDK`, `Ordieu`, typed integration contracts and event names |
| `ordieu/discord` | `DiscordAdapter`, `fromInteraction` |
| `ordieu/testing` | Isolated in-memory test harness |
| `ordieu/versioning` | Release identity, grammar, lifecycle and validation |

## Embed

```ts
import { openSDK, type Case, type Actor } from 'ordieu/sdk';
const trusted = Object.freeze({ id: 'admin' });
const sdk = openSDK({
  release: 'dev.6', database: './moderation.sqlite',
  authenticate: ctx => ctx === trusted ? { actorId: trusted.id, actorType: 'user' } : undefined,
  authorize: ({context}) => context === trusted,
});
try {
  const guild = await sdk.guilds.get('guild-a') ?? await sdk.guilds.register(trusted,{id:'guild-a',name:'Guild A'});
  const unsubscribe = sdk.events.on('case.created', e => console.log(e.case.qualifiedReference));
  const record: Case = await guild.cases.create(trusted,{username:'subject',reason:'Spam'}, {idempotencyKey:'interaction-123'});
  const page = await guild.cases.page(trusted,{limit:20,filter:{status:'open'}});
  await guild.cases.close(trusted,record.reference);
  unsubscribe();
} finally { sdk.close(); }
```

This example trusts a single local object. Production hosts must authenticate real identities and authorize actions. Existing `guilds`, `cases`, `data`, `telemetry`, `close` and `onCommitted` APIs are retained (see README). SDK events are trusted process-wide callbacks, not tenant-facing event subscriptions. `events.on` returns an unsubscribe function. Listeners run after successful commit, are isolated from each other by copying payloads, and failures do not roll back changes. They are best-effort, not durable delivery. No listener fires for duplicate creates or no-op changes.

## Durable replay and page contracts

`guild.cases.page(context, {after=0, limit=100, filter={}})` returns `{items,nextCursor,hasMore}` in case-number order. `limit` is 1–1000. Filter fields: status, username, reason, subjectUserId. Continue with the last cursor and same filter. No snapshot across pages: mutations can affect filter membership.

`guild.cases.events(context,{after=0,limit=100})` uses the same page envelope with a **guild-local** stable cursor, not global telemetry counters. The persisted event includes `type`, `caseId`, `guildId`, `caseNumber`, `reference`, `qualifiedReference`, `entry`, and `cursor`. It includes history written before dev.6 adoption. It requires the new `case.events` authorization action. Live event callbacks retain their `case`, `entry`, and `telemetry` payload; historical replay returns the audit entry, not the current case as if it were historical.

For reliable notification processing, poll persisted pages and persist each successful cursor in the host's own store. Restart from the last acknowledged cursor; deduplicate at the destination using guild ID and cursor. A crash can repeat delivery. No automatic polling, broker, exactly-once guarantee, consumer acknowledgement table or delivery worker exists. Global telemetry remains separately authorized. Guild replay uses SQL windowing; full-store integrity validation still limits throughput.

`guild.cases.create(context,input,{idempotencyKey})` accepts a nonblank key up to 200 characters. The receipt is stored atomically with the case and event. Scope is `(guild, actor type, actor ID, key)`. Matching effective input returns the original creation record (not its later state), including after restart. Conflicting input rejects. Each retry authenticates/authorizes; keys never bypass permissions. Receipts are retained indefinitely. No generic mutation idempotency API is provided; existing close/reopen/reason methods retain their no-op behavior.

## Discord

```js
import { openSDK } from 'ordieu/sdk';
import { DiscordAdapter, fromInteraction } from 'ordieu/discord';
const sdk = openSDK({release:'dev.6',database:'./discord.sqlite',
  ...DiscordAdapter({
    resolveIdentity: verifyInteractionAndMembership, // implement in your trusted host
    moderatorRoles: ['staff-role-id'], administratorRoles: ['admin-role-id'],
    allowGlobal: (request,identity) => isVerifiedOperator(request,identity),
  }),
});
// In a verified Discord interaction handler:
const bound = await fromInteraction(sdk, interaction);
const record = await bound.cases.create({username:member.user.username,reason:'Spam',subjectUserIds:[member.id]}, {idempotencyKey:interaction.id});
```

The host resolver must check interaction provenance and current membership/roles; it returns `{userId,guildId,roleIds}` or undefined. It is called independently for authentication and authorization, and should return a verified snapshot for the current request. Raw request JSON is not identity. The adapter denies cross-guild operations, unrecognized actions, and global actions unless expressly allowed by the host callback. Moderator roles allow case actions; administrator roles additionally allow rename, retirement and export. Role IDs are explicit; no implicit Discord Administrator permission shortcut. `fromInteraction` only binds a context and guild handle; it does not itself authenticate or grant rights. Registry lookup exposes metadata to the trusted process. No Discord login, REST calls, gateway connection, command registration or moderation side effects are included.

## Test harness

```js
import { createTestSDK } from 'ordieu/testing';
const {ordieu,context,close}=createTestSDK();
try {
  const admin=context('test-admin');
  const guild=await ordieu.guilds.register(admin,{id:'test',name:'Test Guild'});
  await guild.cases.create(admin,{username:'x',reason:'test'});
} finally { close(); }
```

Unknown objects do not authenticate. The default harness authorizes known identities; pass `authorize` and `clock` for permission and time tests. It is for testing only. Type checking is available via `npm run test:types` with TypeScript 5.8.3 installed. No remote SDK/client protocol is invented in this release: an HTTP client requires a specified server/authentication contract, and is not a dependency of the local SDK.
