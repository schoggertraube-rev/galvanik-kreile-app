import { LAGER_OBERFLAECHE_COPY as COPY } from "../../../../ui/lagerOberflaecheCopy.ts";
/* This operation changes master data only. A booked balance is never adjusted here. */
const collections = { product: 'products', stock: 'stocks', place: 'places', floor: 'floors', group: 'groups' };
const nouns = { product: COPY.text0663, stock: COPY.text0664, place: COPY.text0665, floor: COPY.text0666, group: COPY.text0667 };
const relationKeys = {
    product: new Set(['product', 'productId', 'materialId', 'candidate', 'candidateId', 'pid']),
    stock: new Set(['stock', 'stockId', COPY.text0668, COPY.text0669]),
    place: new Set(['place', 'placeId', 'from', 'to', 'parent']),
    floor: new Set(['floor', 'floorId']),
    group: new Set(['group', 'groupId'])
};
function refers(record, kind, id) {
    if (!record || typeof record !== 'object')
        return false;
    if (record.kind === kind && record.target === id)
        return true;
    return Object.entries(record).some(([key, value]) => (relationKeys[kind].has(key) && value === id) || refers(value, kind, id));
}
function scopeIncludes(scope, kind, id) {
    if (scope === kind + ':' + id || (kind === 'place' && scope === id))
        return true;
    if (!scope?.startsWith('selection:'))
        return false;
    return JSON.parse(scope.slice(10)).some(part => scopeIncludes(part, kind, id));
}
function inventoryUses(inventory, kind, id, except = null) {
    return inventory && (scopeIncludes(inventory.scope, kind, id) ||
        inventory.rows.some(row => row !== except && refers(row, kind, id)));
}
function cancellableRow(s, stock) {
    const inv = s.inventory;
    if (!inv || stock.createdForInventory !== inv.id || !stock.unbookedSetup || stock.rev !== 0 ||
        stock.qty !== null || stock.opened || stock.quality !== 'unknown')
        return null;
    const row = inv.rows.find(line => line.stock === stock.id);
    return row?.addedStockInInventory === inv.id && row.expected === null && row.count === null &&
        !row.countToken && !row.countedBy && !row.countedAt ? row : null;
}
function eventUses(event, kind, id) {
    // Creation alone does not constitute a stock movement. Its audit identity is retained.
    if (event.type === 'capture' && kind === 'product' && !event.changes?.length)
        return false;
    if (event.type === 'remove-entry')
        return false;
    if (refers(event, kind, id))
        return true;
    return kind === 'stock' && event.changes?.some(change => change.id === id);
}
function referenceReason(s, kind, id, except = null) {
    if (except && s.inventory.rows.length === 1 &&
        (!s.inventory.startedWithFirstCapture || s.events.some(e => e.inventory === s.inventory.id) ||
            s.annotations?.some(a => a.inventory === s.inventory.id)))
        return COPY.text0204;
    if (inventoryUses(s.inventory, kind, id, except))
        return COPY.text0205;
    if (s.archives.some(inv => inventoryUses(inv, kind, id)) || refers(s.annotations, kind, id))
        return COPY.text0206;
    if (s.events.some(event => eventUses(event, kind, id)) || refers(s.quickRuns, kind, id))
        return COPY.text0207;
    if (refers(s.labels, kind, id) || refers(s.printJobs, kind, id))
        return COPY.text0208;
    if ([s.orders, s.receipts, s.bills, s.documents, s.imports, s.mappings, s.categoryAliases,
        s.connection.receipts, s.connection.invoices, s.connection.receivingDraft].some(list => refers(list, kind, id)))
        return COPY.text0209;
    if ([s.commercial.purchases, s.commercial.drafts, s.commercial.offers].some(list => refers(list, kind, id)))
        return COPY.text0210;
    if (refers(s.finds, kind, id))
        return COPY.text0211;
    return '';
}
function stockReason(s, row, owner = null) {
    // Older V15 entries predate the setup marker. Their configured starting row and capture
    // together identify a never-initialised placeholder; preloaded unknown quantities stay protected.
    const capturedStartingRow = row.unbookedSetup === undefined && row.product === owner &&
        s.products.some(p => p.id === owner && p.route?.stock === row.id) &&
        s.events.some(e => e.type === 'capture' && e.product === owner && !e.changes?.length);
    const pristinePlaceholder = (row.unbookedSetup === true || capturedStartingRow) &&
        row.qty === null && row.quality === 'unknown' && row.rev === 0 && !row.opened;
    if (row.qty === null && !pristinePlaceholder)
        return COPY.text0212;
    if (row.qty !== 0 && !pristinePlaceholder)
        return COPY.text0213;
    if (row.opened || row.quality !== 'exact' && !pristinePlaceholder)
        return COPY.text0214;
    const reason = referenceReason(s, 'stock', row.id, cancellableRow(s, row));
    if (reason)
        return reason;
    if (row.rev !== 0)
        return COPY.text0215;
    if (s.products.some(p => p.id !== owner && p.route?.stock === row.id))
        return COPY.text0216;
    return '';
}
export function removalReason(s, kind, id) {
    if (!Object.hasOwn(collections, kind) || typeof id !== 'string' || !id)
        return COPY.text0217;
    const entry = s[collections[kind]].find(row => row.id === id);
    if (!entry)
        return COPY.text0218;
    if (kind === 'stock')
        return stockReason(s, entry);
    if (kind === 'floor' && s.places.some(p => p.floor === id))
        return COPY.text0219;
    if (kind === 'place') {
        if (s.places.some(p => p.parent === id))
            return COPY.text0220;
        if (s.stocks.some(row => row.place === id))
            return COPY.text0221;
        if (s.defaults?.receiptPlace === id || Object.values(s.defaults?.destinationByFamily || {}).includes(id))
            return COPY.text0222;
        if (s.products.some(p => p.route?.to === id))
            return COPY.text0223;
    }
    if (kind === 'group' && s.products.some(p => p.group === id))
        return COPY.text0224;
    if (kind === 'product') {
        const rows = s.stocks.filter(row => row.product === id);
        for (const row of rows) {
            const reason = stockReason(s, row, id);
            if (reason)
                return reason;
        }
        if (rows.length > 1)
            return COPY.text0225;
        if (Object.entries(s.commercial.groups || {}).some(([peer, group]) => peer !== id && group === id))
            return COPY.text0226;
        return referenceReason(s, kind, id, rows.length === 1 ? cancellableRow(s, rows[0]) : null);
    }
    return referenceReason(s, kind, id);
}
export function historyProduct(s, id) {
    const active = s.products.find(p => p.id === id);
    if (active)
        return active;
    return s.events.find(event => event.type === 'remove-entry' && event.removed?.kind === 'product' && event.removed.id === id)?.removed;
}
export function nextMaterialCode(s) {
    const codes = [...s.products.map(p => p.code),
        ...s.events.filter(e => e.type === 'remove-entry' && e.removed?.kind === 'product').map(e => e.removed.code)];
    const highest = codes.reduce((max, code) => {
        const match = /^M-(\d+)$/.exec(code);
        return match ? Math.max(max, Number(match[1])) : max;
    }, 100);
    return 'M-' + (highest + 1);
}
export function removeEntry(s, kind, id, runtime, placePath) {
    const reason = removalReason(s, kind, id);
    if (reason)
        throw Error(reason);
    const next = structuredClone(s);
    const entry = next[collections[kind]].find(row => row.id === id);
    const removed = { kind, id, name: entry.name || nouns[kind] };
    if (kind === 'place' || kind === 'stock')
        removed.path = placePath(s, kind === 'place' ? entry.id : entry.place);
    const stock = kind === 'stock' ? entry : kind === 'product' ? s.stocks.find(row => row.product === id) : null;
    const correction = stock && cancellableRow(s, stock);
    if (correction) {
        removed.inventoryId = s.inventory.id;
        removed.stockId = stock.id;
        removed.path = placePath(s, stock.place);
        next.inventory.rows = next.inventory.rows.filter(row => row.stock !== stock.id);
        if (!next.inventory.rows.length) {
            removed.emptyInventoryDraft = true;
            next.inventory = null;
        }
    }
    if (kind === 'product') {
        Object.assign(removed, { code: entry.code, variant: entry.variant, unit: entry.unit });
        // Only a single empty, unused product-owned starting position can reach this point.
        next.stocks = next.stocks.filter(row => row.product !== id);
        delete next.commercial.policies[id];
        delete next.commercial.groups[id];
    }
    if (kind === 'stock') {
        const product = s.products.find(p => p.id === entry.product);
        removed.name = [product?.name, product?.variant, removed.path].filter(Boolean).join(' · ') || nouns[kind];
    }
    next[collections[kind]] = next[collections[kind]].filter(row => row.id !== id);
    next.events.push({ id: 'event-' + runtime.newId(), type: 'remove-entry', label: nouns[kind] + ' entfernt · ' + removed.name +
            (removed.variant ? ' · ' + removed.variant : ''), at: runtime.now(), removed, changes: [] });
    return next;
}
