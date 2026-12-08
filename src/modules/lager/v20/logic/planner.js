import { LAGER_OBERFLAECHE_COPY as COPY } from "../../../../ui/lagerOberflaecheCopy.ts";
import { createProjection } from './projection.js';
const commands = new Set(['quick', COPY.text0609, 'undo', 'receipt', COPY.text0610, 'count', COPY.text0611, COPY.text0612, COPY.text0613, COPY.text0614, COPY.text0615, 'settings', 'route', COPY.text0616, COPY.text0617, COPY.text0618, COPY.text0619, COPY.text0620, 'print', COPY.text0621, COPY.text0622, COPY.text0623, COPY.text0624, 'config', 'purchase', 'draft', COPY.text0625, COPY.text0626, COPY.text0627]);
commands.add(COPY.text0628);
const quantityIndexes = { quick: [1], count: [1], receiveOrder: [2], invoiceOrder: [2, 3], documentQuantity: [2] };
const clone = x => JSON.parse(JSON.stringify(x));
const decimalFields = new Set(['qty', 'pack', 'min', 'markup', COPY.text0629, COPY.text0630, 'content']);
function mapDecimals(value, convert, key = '') {
    if (value === null || value === undefined)
        return value;
    if (Array.isArray(value))
        return value.map(v => mapDecimals(v, convert, key === 'steps' ? 'qty' : ''));
    if (typeof value === 'object')
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapDecimals(v, convert, k)]));
    return decimalFields.has(key) ? convert(value) : value;
}
export function encodeArguments(kind, args) {
    const out = mapDecimals(clone(args), String);
    for (const i of quantityIndexes[kind] || [])
        out[i] = String(out[i]);
    if (kind === 'settings' && out[1].target !== null)
        out[1].target = String(out[1].target);
    return out;
}
export function decodeArguments(kind, args) {
    const parse = v => {
        if (typeof v !== 'string' || !/^\d+(?:\.\d+)?$/.test(v))
            throw Error(COPY.text0631);
        const n = Number(v);
        if (!Number.isFinite(n) || n > 1e12)
            throw Error(COPY.text0001);
        return n;
    };
    const out = mapDecimals(clone(args), parse);
    for (const i of quantityIndexes[kind] || [])
        out[i] = parse(out[i]);
    if (kind === 'settings' && out[1].target !== null)
        out[1].target = parse(out[1].target);
    return out;
}
export function runOperation(state, operation, clock, defaults) {
    let serial = 0;
    const model = createProjection({ now: () => clock, newId: () => operation.operationId + '-' + (++serial), defaults: () => defaults });
    const fn = model[operation.kind];
    if (typeof fn !== 'function')
        throw Error(COPY.text0002);
    const result = fn(state, ...decodeArguments(operation.kind, operation.args));
    return result?.state || result;
}
export function createPlanner(port, runtime, initial) {
    let snapshot = initial, pending = initial.pendingCommands?.[0] || null;
    const plans = new WeakMap();
    const rules = createProjection({ now: runtime.now, newId: runtime.newId, defaults: () => snapshot.view.defaults });
    const model = new Proxy(rules, { get(target, key) {
            const fn = target[key];
            if (typeof fn !== 'function')
                return fn;
            if (key === 'copy')
                return state => {
                    const next = fn(state);
                    if (plans.has(state))
                        plans.set(next, plans.get(state));
                    return next;
                };
            if (key === COPY.text0632)
                return (state, context) => {
                    const next = clone(state);
                    next.connection.activeWork = context;
                    if (plans.has(state))
                        plans.set(next, plans.get(state));
                    return next;
                };
            if (!commands.has(key))
                return fn;
            return (state, ...args) => {
                const operation = { kind: key, args: encodeArguments(key, args), operationId: runtime.newId() };
                if (key === 'count')
                    operation.subject = { inventoryId: state.inventory.id, stockId: state.inventory.rows[args[0]].stock, materialId: state.inventory.rows[args[0]].product };
                let serial = 0;
                const projection = createProjection({ now: runtime.now, newId: () => operation.operationId + '-' + (++serial), defaults: () => snapshot.view.defaults });
                const result = projection[key](state, ...args), next = result?.state || result;
                plans.set(next, [...(plans.get(state) || []), operation]);
                return result;
            };
        } });
    function adopt(result) {
        if (result.status === 'saved') {
            snapshot = result.snapshot;
            pending = snapshot.pendingCommands?.[0] || null;
            return { snapshot, eventId: result.eventId };
        }
        if (result.status === 'conflict') {
            snapshot = result.snapshot;
            pending = null;
            throw Object.assign(Error(result.message), { snapshot });
        }
        if (result.status === 'rejected') {
            pending = null;
            throw Error(result.message);
        }
        throw Error(result.message || COPY.text0003);
    }
    return { model, get pending() { return pending; }, accept(next) { snapshot = next; },
        prepareUndo(state, eventId) {
            const next = clone(state);
            plans.set(next, [{ kind: 'undo', args: [eventId], operationId: runtime.newId() }]);
            return next;
        },
        async commit(next) {
            if (pending)
                throw Error(COPY.text0004);
            const operations = plans.get(next) || [];
            if (!operations.length) {
                const a = clone(snapshot.view), b = clone(next);
                for (const s of [a, b]) {
                    s.connection.activeWork = null;
                    s.connection.receivingDraft = null;
                    if (s.inventory)
                        delete s.inventory.importId;
                }
                if (JSON.stringify(a) !== JSON.stringify(b))
                    throw Error(COPY.text0005);
                snapshot = { ...snapshot, view: next };
                return { snapshot };
            }
            const command = { commandId: runtime.newId(), expectedRevision: snapshot.revision, operations, occurredAt: runtime.now(), workContext: next.connection.activeWork || null };
            pending = command;
            let result;
            try {
                result = await port.execute(command);
            }
            catch {
                throw Error(COPY.text0003);
            }
            return adopt(result);
        },
        async retry() {
            if (!pending) {
                snapshot = await port.load();
                return snapshot;
            }
            let result;
            try {
                result = await port.getCommand(pending.commandId);
                if (result.status === 'unknown')
                    result = await port.execute(pending);
            }
            catch {
                throw Error(COPY.text0006);
            }
            return adopt(result).snapshot;
        }
    };
}
