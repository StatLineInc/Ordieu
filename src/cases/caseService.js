import { normalizeActor } from './audit.js';
import { ValidationError } from './errors.js';

/** Application boundary: trusted authentication/authorization adapters, commit, then notification. */
export class CaseService {
    #storage;
    #authenticate;
    #authorize;
    #onCommitted;
    constructor(storage, { authenticate, authorize, onCommitted } = {}) {
        if (!storage || typeof storage.load !== 'function' || typeof storage.save !== 'function' || typeof authenticate !== 'function' || typeof authorize !== 'function') throw new TypeError('Storage, authenticate and authorize functions are required');
        if (onCommitted !== undefined && typeof onCommitted !== 'function') throw new TypeError('onCommitted must be a function');
        this.#storage = storage; this.#authenticate = authenticate; this.#authorize = authorize; this.#onCommitted = onCommitted;
    }
    async execute(context, input) {
        const command = structuredClone(input);
        const actions = ['createCase','closeCase','reopenCase','updateCaseReason'];
        if (!command || !actions.includes(command.action)) throw new ValidationError('Unsupported case command');
        if (Object.hasOwn(command, 'actor') || Object.hasOwn(command, 'actorId') || Object.hasOwn(command, 'actorType')) throw new ValidationError('Command must not supply an actor');
        const actor = normalizeActor(await this.#authenticate(context), true);
        const manager = await this.#storage.load({ strict: true, requireActor: true });
        const record = command.action === 'createCase' ? undefined : manager.getCase(command.caseNumber);
        if (await this.#authorize({ context, actor: structuredClone(actor), command: structuredClone(command), case: record }) !== true) throw new ValidationError('Case action not authorized');
        if (this.#onCommitted) for (const event of ['caseCreated','caseClosed','caseReopened','caseReasonUpdated']) manager.on(event, payload => this.#onCommitted(event,payload));
        let result;
        switch (command.action) {
            case 'createCase': result = manager.createCase(command.username,command.reason,actor,command.identity); break;
            case 'updateCaseReason': result = manager.updateCaseReason(command.caseNumber,command.reason,actor); break;
            default: result = manager[command.action](command.caseNumber,actor);
        }
        if (result !== false) await this.#storage.save(manager);
        return result;
    }
}
