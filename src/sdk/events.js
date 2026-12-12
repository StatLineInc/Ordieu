import { ValidationError } from '../cases/errors.js';
export const EVENT_NAMES=Object.freeze(['case.created','case.closed','case.reopened','case.reasonUpdated']);
const mapping={caseCreated:'case.created',caseClosed:'case.closed',caseReopened:'case.reopened',caseReasonUpdated:'case.reasonUpdated'};
export function createEvents() {
    const listeners=new Map(); let closed=false;
    const subscribe=(name,listener)=>{
        if(closed||!EVENT_NAMES.includes(name)||typeof listener!=='function')throw new ValidationError('Invalid event subscription');
        const group=listeners.get(name)??new Set();listeners.set(name,group);
        const subscription={listener};group.add(subscription);
        return ()=>group.delete(subscription);
    };
    return {facade:Object.freeze({on:subscribe}),close(){closed=true;listeners.clear();},emit(action,payload){
        const name=mapping[action];
        for(const {listener} of [...(listeners.get(name)??[])]){
            try{Promise.resolve(listener({...structuredClone(payload),type:name})).catch(()=>process.emitWarning('Ordieu SDK listener failed'));}catch{process.emitWarning('Ordieu SDK listener failed');}
        }
    }};
}
