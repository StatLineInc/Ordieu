import { Ordieu } from '../ordieu.js';
import { assertRelease } from '../versioning/index.js';
export { Ordieu } from '../ordieu.js';
export { EVENT_NAMES } from './events.js';
/** Explicitly pin a local application. No remote checks or automatic upgrades. */
export function openSDK(options) {
    if(!options||typeof options.database!=='string'||!options.database.trim()||options.database===':memory:')throw new TypeError('SDK requires an explicit persistent database path');
    assertRelease(options.release);
    return new Ordieu(options);
}
