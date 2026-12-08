import { LAGER_OBERFLAECHE_COPY as COPY } from "../../../../ui/lagerOberflaecheCopy.ts";
import { historyProduct, nextMaterialCode, removalReason, removeEntry } from './removal.js';
// Preserved pure V14 rules. No seed, browser storage, network or device access.
export function createProjection(runtime) {
    /* Pure projection layer. No production integration or external writes. */
    const MaterialModel = (() => {
        const copy = x => JSON.parse(JSON.stringify(x));
        const id = p => p + "-" + runtime.newId();
        const round = n => Math.round(n * 1000) / 1000;
        const ensure = (ok, text) => {
            if (!ok)
                throw Error(text);
        };
        const qty = (n, zero = false) => ensure(Number.isFinite(n) && n >= (zero ? 0 : .001) && n <= 1000000, COPY.text0007);
        const product = (s, p) => s.products.find(x => x.id === p);
        const rows = (s, p) => s.stocks.filter(r => r.product === p);
        const total = (s, p, reserve = false) => { const rr = rows(s, p).filter(r => !reserve || !r.opened); return { known: round(rr.reduce((n, r) => n + (r.qty ?? 0), 0)), unknown: rr.some(r => r.qty === null), estimated: rr.some(r => r.quality === 'estimate'), open: rows(s, p).filter(r => r.opened).length }; };
        const incoming = (s, p) => round(s.orders.flatMap(o => o.lines).filter(l => l.product === p).reduce((a, l) => a + l.qty - l.received, 0));
        function needs(s) {
            return s.products.flatMap(p => {
                if (p.min === null)
                    return [];
                const t = total(s, p.id, p.mode === 'pack'), inc = incoming(s, p.id), future = t.known + inc;
                if (t.unknown || t.estimated)
                    return [{ product: p.id, check: true, qty: null, incoming: inc }];
                if (future > p.min)
                    return [];
                return [{ product: p.id, check: false, qty: round(Math.max(0, Math.ceil((p.target - future) / p.pack) * p.pack)), incoming: inc }].filter(x => x.qty !== 0);
            });
        }
        function record(s, type, label, changes = [], extra = {}) {
            const e = { id: id('event'), type, label, at: new Date(runtime.now()).toISOString(), changes, ...extra };
            s.events.push(e);
            return e;
        }
        function transact(s, { kind, stockId, n, to }) {
            qty(n);
            const next = copy(s), r = next.stocks.find(x => x.id === stockId), p = product(next, r?.product);
            ensure(r && p, COPY.text0008);
            ensure(r.qty !== null, COPY.text0009);
            ensure(n <= r.qty, COPY.text0010);
            if ([COPY.text0633, COPY.text0634].includes(p.unit))
                ensure(Number.isInteger(n), COPY.text0011);
            ensure(['use', 'move', 'open'].includes(kind), COPY.text0012);
            if (kind === 'move' || kind === 'open')
                ensure(next.places.some(x => x.id === to) && (kind === 'open' || to !== r.place), COPY.text0013);
            const before = copy(r);
            r.qty = round(r.qty - n);
            r.rev++;
            const changes = [{ id: r.id, before, after: copy(r) }];
            if (kind === 'move') {
                let target = next.stocks.find(x => x.product === r.product && x.place === to && !x.opened && x.qty !== null);
                const old = target ? copy(target) : null;
                if (!target) {
                    target = { id: id('stock'), product: r.product, place: to, qty: 0, quality: r.quality, opened: false, rev: 0 };
                    next.stocks.push(target);
                }
                target.qty = round(target.qty + n);
                if (r.quality === 'estimate')
                    target.quality = 'estimate';
                target.rev++;
                changes.push({ id: target.id, before: old, after: copy(target) });
            }
            if (kind === 'open') {
                ensure(p.mode === 'pack' && n === p.pack, COPY.text0014);
                const target = { id: id('stock'), product: r.product, place: to, qty: null, capacity: n, quality: 'unknown', opened: true, rev: 0 };
                next.stocks.push(target);
                changes.push({ id: target.id, before: null, after: copy(target) });
            }
            record(next, kind, ({ use: COPY.text0635, move: COPY.text0636, open: COPY.text0015 })[kind], changes, { product: p.id, qty: n, from: before.place, to: to || null });
            return next;
        }
        function undo(s, eventId) {
            const next = copy(s), e = next.events.find(x => x.id === eventId);
            ensure(e && ['use', 'move', 'open'].includes(e.type) && !next.events.some(x => x.reverses === eventId), COPY.text0016);
            ensure(e.changes.every(c => next.stocks.find(x => x.id === c.id)?.rev === c.after.rev), COPY.text0017);
            for (const c of e.changes) {
                const index = next.stocks.findIndex(x => x.id === c.id);
                if (c.before)
                    next.stocks[index] = { ...c.before, rev: c.after.rev + 1 };
                else
                    next.stocks.splice(index, 1);
            }
            record(next, 'reverse', COPY.text0637, [], { reverses: eventId });
            return next;
        }
        const withinPlace = (s, place, target) => {
            const seen = new Set();
            while (place && !seen.has(place)) {
                if (place === target)
                    return true;
                seen.add(place);
                place = s.places.find(p => p.id === place)?.parent;
            }
            return false;
        };
        const scoped = (s, scope) => {
            if (scope.startsWith('selection:')) {
                const parts = JSON.parse(scope.slice(10));
                ensure(Array.isArray(parts) && parts.every(p => typeof p === 'string' && !p.startsWith('selection:')), COPY.text0018);
                const ids = new Set(parts.flatMap(p => scoped(s, p).map(r => r.id)));
                return scoped(s, 'all').filter(r => ids.has(r.id));
            }
            return s.stocks.filter(r => scope === 'all' || withinPlace(s, r.place, scope.replace(/^place:/, '')) || scope === 'floor:' + s.places.find(p => p.id === r.place)?.floor || scope === 'product:' + r.product || scope === 'stock:' + r.id || scope === 'group:' + s.products.find(p => p.id === r.product)?.group).sort((a, b) => {
                const ap = s.places.find(p => p.id === a.place), bp = s.places.find(p => p.id === b.place);
                return s.floors.findIndex(f => f.id === ap?.floor) - s.floors.findIndex(f => f.id === bp?.floor) || s.places.indexOf(ap) - s.places.indexOf(bp);
            });
        };
        function startCount(s, scope = 'all') {
            ensure(!s.inventory, COPY.text0019);
            const next = copy(s);
            const list = scoped(next, scope);
            ensure(list.length, COPY.text0020);
            next.inventory = { id: id('inv'), scope, startedAt: new Date(runtime.now()).toISOString(), rows: list.map(r => ({ stock: r.id, product: r.product, place: r.place, count: null, quality: 'exact', expected: r.qty, rev: r.rev })) };
            return next;
        }
        function count(s, index, n, quality = 'exact') {
            qty(n, true);
            const next = copy(s), r = next.inventory?.rows[index];
            ensure(r, COPY.text0021);
            const actual = next.stocks.find(x => x.id === r.stock);
            ensure(actual, COPY.text0022);
            const p = product(next, r.product);
            if ([COPY.text0633, COPY.text0634].includes(p.unit))
                ensure(Number.isInteger(n), COPY.text0023);
            ensure(['exact', 'estimate'].includes(quality), COPY.text0024);
            Object.assign(r, { count: n, quality, expected: actual.qty, rev: actual.rev });
            return next;
        }
        function countConflicts(s) {
            if (!s.inventory)
                return [];
            const issues = s.inventory.rows.filter(r => { const actual = s.stocks.find(x => x.id === r.stock); return !actual || actual.rev !== r.rev; }).map(r => r.stock);
            for (const row of scoped(s, s.inventory.scope))
                if (!s.inventory.rows.some(r => r.stock === row.id))
                    issues.push(row.id);
            return issues;
        }
        function refreshCount(s) {
            const next = copy(s), inv = next.inventory;
            ensure(inv, COPY.text0025);
            const list = scoped(next, inv.scope);
            inv.rows = list.map(r => { const old = inv.rows.find(x => x.stock === r.id); return old && old.rev === r.rev ? old : { stock: r.id, product: r.product, place: r.place, count: null, quality: 'exact', expected: r.qty, rev: r.rev }; });
            return next;
        }
        function closeCount(s) {
            const next = copy(s), inv = next.inventory;
            ensure(inv, COPY.text0026);
            ensure(inv.rows.every(r => r.count !== null), COPY.text0027);
            ensure(!countConflicts(next).length, COPY.text0028);
            for (const r of inv.rows) {
                const actual = next.stocks.find(x => x.id === r.stock);
                actual.qty = r.count;
                actual.quality = r.quality;
                actual.rev++;
                if (r.count === 0)
                    actual.opened = false;
            }
            const archive = { ...inv, closedAt: new Date(runtime.now()).toISOString() };
            next.archives.push(archive);
            record(next, 'inventory', COPY.text0029, [], { inventory: inv.id, positions: inv.rows.length });
            next.inventory = null;
            return next;
        }
        function addPlace(s, name, floor) { ensure(name.trim(), COPY.text0030); ensure(s.floors.some(x => x.id === floor), COPY.text0031); ensure(!s.places.some(x => x.floor === floor && x.name.toLowerCase() === name.trim().toLowerCase()), COPY.text0032); const next = copy(s); next.places.push({ id: id('place'), name: name.trim().slice(0, 50), floor }); return next; }
        function addGroup(s, name) { ensure(name.trim(), COPY.text0033); ensure(!s.groups.some(x => x.name.toLowerCase() === name.trim().toLowerCase()), COPY.text0034); const next = copy(s); next.groups.push({ id: id('group'), name: name.trim().slice(0, 50), tone: 'steel' }); return next; }
        function regroup(s, p, g) { const next = copy(s); ensure(next.groups.some(x => x.id === g), COPY.text0035); product(next, p).group = g; record(next, 'organize', COPY.text0036, [], { product: p }); return next; }
        function addProduct(s, data) {
            const next = copy(s);
            ensure(data.name?.trim(), COPY.text0037);
            ensure(next.places.some(x => x.id === data.place), COPY.text0038);
            ensure(next.groups.some(x => x.id === data.group), COPY.text0039);
            ensure(!next.products.some(x => x.name.toLowerCase() === data.name.trim().toLowerCase() && x.variant.toLowerCase() === (data.variant || '').toLowerCase()), COPY.text0040);
            const p = { id: id('product'), code: nextMaterialCode(next), name: data.name.trim().slice(0, 60), variant: data.variant || '', unit: data.unit, pack: 1, min: null, target: null, price: null, vendor: COPY.text0041, group: data.group, shape: data.shape || 'box', mode: 'exact' };
            next.products.push(p);
            next.stocks.push({ id: id('stock'), product: p.id, place: data.place, qty: null, quality: 'unknown', opened: false, rev: 0 });
            record(next, 'capture', COPY.text0042, [], { product: p.id });
            return next;
        }
        function placeOrder(s, lines) {
            const next = copy(s);
            ensure(lines.length, COPY.text0638);
            const allowed = needs(next);
            ensure(new Set(lines.map(l => l.product)).size === lines.length, COPY.text0639);
            for (const l of lines) {
                qty(l.qty);
                const n = allowed.find(x => x.product === l.product);
                ensure(n && !n.check, COPY.text0043);
                ensure(l.qty === n.qty, COPY.text0044);
            }
            const vendors = [...new Set(lines.map(l => product(next, l.product).vendor))];
            for (const vendor of vendors) {
                const ol = lines.filter(l => product(next, l.product).vendor === vendor).map(l => ({ ...l, received: 0, price: product(next, l.product).price }));
                next.orders.push({ id: id('order'), number: 'B-' + String(next.orders.length + 1).padStart(3, '0'), vendor, lines: ol, at: new Date(runtime.now()).toISOString() });
            }
            record(next, 'order', COPY.text0045, [], { positions: lines.length });
            return next;
        }
        function receive(s, orderId, lines) {
            const next = copy(s), o = next.orders.find(x => x.id === orderId);
            ensure(o, COPY.text0046);
            ensure(lines.length && lines.some(l => l.qty > 0), COPY.text0047);
            ensure(new Set(lines.map(l => l.product)).size === lines.length, COPY.text0640);
            for (const l of lines) {
                qty(l.qty, true);
                const ol = o.lines.find(x => x.product === l.product);
                ensure(ol && l.qty <= round(ol.qty - ol.received), COPY.text0048);
                ensure(next.places.some(x => x.id === l.place), COPY.text0049);
                const p = product(next, l.product);
                if ([COPY.text0633, COPY.text0634].includes(p.unit))
                    ensure(Number.isInteger(l.qty), COPY.text0050);
            }
            const received = lines.filter(l => l.qty > 0);
            for (const l of received) {
                o.lines.find(x => x.product === l.product).received = round(o.lines.find(x => x.product === l.product).received + l.qty);
                let row = next.stocks.find(r => r.product === l.product && r.place === l.place && r.qty !== null && !r.opened);
                if (!row) {
                    row = { id: id('stock'), product: l.product, place: l.place, qty: 0, quality: 'exact', opened: false, rev: 0 };
                    next.stocks.push(row);
                }
                row.qty = round(row.qty + l.qty);
                row.rev++;
            }
            const receipt = { id: id('receipt'), number: 'WE-' + String(next.receipts.length + 1).padStart(3, '0'), order: orderId, lines: received, at: new Date(runtime.now()).toISOString() };
            next.receipts.push(receipt);
            record(next, 'receive', COPY.text0051, [], { receipt: receipt.id });
            return next;
        }
        function invoice(s, receiptId, mismatch = false) {
            const next = copy(s), r = next.receipts.find(x => x.id === receiptId);
            ensure(r, COPY.text0052);
            ensure(!next.bills.some(x => x.receipt === receiptId), COPY.text0053);
            const o = next.orders.find(x => x.id === r.order);
            next.bills.push({ id: id('bill'), number: 'RE-' + String(next.bills.length + 1).padStart(3, '0'), receipt: receiptId, order: o.id, lines: r.lines.map((l, i) => ({ product: l.product, qty: l.qty + (mismatch && i === 0 ? 1 : 0), price: o.lines.find(x => x.product === l.product).price })), approved: false });
            record(next, 'invoice', COPY.text0054);
            return next;
        }
        function billMatches(s, b) { const r = s.receipts.find(x => x.id === b.receipt), o = s.orders.find(x => x.id === b.order); return b.lines.every(l => Number.isFinite(l.price) && l.qty === r.lines.find(x => x.product === l.product)?.qty && l.price === o.lines.find(x => x.product === l.product)?.price); }
        function approve(s, billId) { const next = copy(s), b = next.bills.find(x => x.id === billId); ensure(b && !b.approved, COPY.text0055); ensure(billMatches(next, b), COPY.text0056); b.approved = true; record(next, 'approve', COPY.text0057, [], { bill: billId }); return next; }
        return { copy, id, round, product, rows, total, incoming, needs, scoped, transact, undo, startCount, count, countConflicts, refreshCount, closeCount, addPlace, addGroup, regroup, addProduct, placeOrder, receive, invoice, billMatches, approve };
    })();
    /* Interaction projection without external services. */
    const TouchModel = (() => {
        const B = MaterialModel;
        const ok = (test, msg) => {
            if (!test)
                throw Error(msg);
        };
        const normalize = s => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
        function valid(n, unit, zero = false) {
            ok(Number.isFinite(n) && n >= (zero ? 0 : .001) && n <= 1000000, COPY.text0058);
            if ([COPY.text0633, COPY.text0634].includes(unit))
                ok(Number.isInteger(n), COPY.text0059);
            else
                ok(Math.abs(n * 1000 - Math.round(n * 1000)) < .000001, COPY.text0060);
        }
        const reserves = (s, id) => s.stocks.filter(r => r.product === id && r.state === 'reserve');
        const reserveTotal = (s, id) => { const rr = reserves(s, id); return { known: B.round(rr.reduce((a, r) => a + (r.qty ?? 0), 0)), unknown: !rr.length || rr.some(r => r.qty === null), estimated: rr.some(r => r.quality !== 'exact' && r.qty !== null) }; };
        function checkCommand(s, key, signature) {
            ok(key, COPY.text0061);
            const prior = s.commands.find(c => c.key === key);
            if (prior)
                ok(prior.signature === signature, COPY.text0062);
            return !!prior;
        }
        function issue(s, pid, n, key) {
            const signature = JSON.stringify({ kind: 'issue', pid, n });
            if (checkCommand(s, key, signature))
                return B.copy(s);
            const p = B.product(s, pid), r = s.stocks.find(r => r.id === p?.route?.stock), consume = p?.route?.kind === 'consumption';
            ok(p && r && r.product === pid && (r.state === 'reserve' || consume && r.state === 'in_use'), COPY.text0063);
            ok(r.qty !== null && r.quality === 'exact', COPY.text0064);
            if (!consume)
                ok(p.route.to && p.route.to !== r.place, COPY.text0065);
            valid(n, p.unit);
            ok(n <= r.qty, COPY.text0066);
            if (!consume)
                ok(s.places.some(x => x.id === p.route.to), COPY.text0067);
            const next = B.copy(s), source = next.stocks.find(x => x.id === r.id), before = B.copy(source), targetState = p.unit === 'l' ? 'process' : 'in_use';
            source.qty = B.round(source.qty - n);
            source.rev++;
            if (consume) {
                const e = { id: B.id('event'), type: 'issue', movementKind: 'consumption', label: COPY.text0068, at: new Date(runtime.now()).toISOString(), product: pid, qty: n, from: r.place, to: p.route.to, changes: [{ id: source.id, before, after: B.copy(source) }] };
                next.events.push(e);
                next.commands.push({ key, signature, event: e.id });
                return next;
            }
            let target = next.stocks.find(x => x.product === pid && x.place === p.route.to && x.state === targetState && x.qty !== null && x.quality === 'exact' && !x.opened);
            const old = target ? B.copy(target) : null;
            if (!target) {
                target = { id: B.id('stock'), product: pid, place: p.route.to, qty: 0, quality: 'exact', opened: false, rev: 0, state: targetState };
                next.stocks.push(target);
            }
            target.qty = B.round(target.qty + n);
            target.rev++;
            const e = { id: B.id('event'), type: 'issue', label: p.unit === 'l' ? COPY.text0069 : COPY.text0070, at: new Date(runtime.now()).toISOString(), product: pid, qty: n, from: r.place, to: p.route.to, changes: [{ id: source.id, before, after: B.copy(source) }, { id: target.id, before: old, after: B.copy(target) }] };
            next.events.push(e);
            next.commands.push({ key, signature, event: e.id });
            return next;
        }
        function undo(s, eid) {
            const next = B.copy(s), e = next.events.find(e => e.id === eid);
            ok(e && ['issue', 'receipt'].includes(e.type) && !next.events.some(x => x.reverses === eid), COPY.text0071);
            ok(e.changes.every(c => next.stocks.find(r => r.id === c.id)?.rev === c.after.rev), COPY.text0072);
            for (const c of e.changes) {
                const i = next.stocks.findIndex(r => r.id === c.id);
                if (c.before)
                    next.stocks[i] = { ...c.before, rev: c.after.rev + 1 };
                else
                    next.stocks.splice(i, 1);
            }
            next.events.push({ id: B.id('event'), type: 'reverse', label: COPY.text0641, at: new Date(runtime.now()).toISOString(), changes: [], reverses: eid });
            if (e.document) {
                next.documents.find(d => d.id === e.document).reversed = true;
            }
            return next;
        }
        function route(s, pid, stock, to) { const next = B.copy(s), p = B.product(next, pid), r = next.stocks.find(r => r.id === stock); ok(p && r && r.product === pid && r.state === 'reserve', COPY.text0073); ok(next.places.some(x => x.id === to) && r.place !== to, COPY.text0074); p.route = { stock, to }; return next; }
        function receipt(s, lines, key, documentId = null) {
            const signature = JSON.stringify({ kind: 'receipt', lines, documentId });
            if (checkCommand(s, key, signature))
                return B.copy(s);
            const next = B.copy(s), doc = documentId ? next.documents.find(d => d.id === documentId) : null;
            if (documentId) {
                ok(doc, COPY.text0075);
                ok(!doc.booked, COPY.text0076);
                ok(doc.kind === 'delivery', COPY.text0077);
                ok(doc.lines.every(l => l.resolved), COPY.text0078);
            }
            ok(lines.length, COPY.text0079);
            const changes = [];
            const seen = new Set();
            if (doc)
                ok(JSON.stringify(lines) === JSON.stringify(doc.lines.map(l => ({ product: l.product, stock: l.stock, qty: l.qty }))), COPY.text0080);
            for (const l of lines) {
                const p = B.product(next, l.product), r = next.stocks.find(r => r.id === l.stock);
                ok(p && r && r.product === p.id && r.state === 'reserve', COPY.text0081);
                ok(!seen.has(r.id), COPY.text0082);
                seen.add(r.id);
                valid(l.qty, p.unit);
                ok(r.qty !== null && r.quality === 'exact', COPY.text0083);
                const before = B.copy(r);
                r.qty = B.round(r.qty + l.qty);
                r.rev++;
                changes.push({ id: r.id, before, after: B.copy(r) });
            }
            const e = { id: B.id('event'), type: 'receipt', label: COPY.text0642, at: new Date(runtime.now()).toISOString(), changes, lines: B.copy(lines), document: documentId };
            next.events.push(e);
            next.commands.push({ key, signature, event: e.id });
            if (doc) {
                doc.booked = true;
                doc.bookedAt = e.at;
                doc.event = e.id;
            }
            return next;
        }
        function resolveLine(s, did, lid, pid) { const next = B.copy(s), d = next.documents.find(d => d.id === did), l = d?.lines.find(l => l.id === lid), p = B.product(next, pid); ok(d && !d.booked && l && p, COPY.text0084); ok(p.family === 'belt', COPY.text0085); l.product = pid; l.stock = p.route.stock; l.resolved = true; l.issue = ''; return next; }
        const countable = (s, scope) => B.scoped(s, scope).filter(r => r.state !== 'process');
        function count(s, index, n, quality = 'exact', expectedRev = null) {
            const line = s.inventory?.rows[index], row = s.stocks.find(r => r.id === line?.stock);
            ok(row, COPY.text0021);
            if (expectedRev !== null)
                ok(row.rev === expectedRev, COPY.text0086);
            valid(n, B.product(s, row.product).unit, true);
            return B.count(s, index, n, quality);
        }
        function startCount(s, scope = 'reserve') { ok(!s.inventory, COPY.text0087); const next = B.copy(s), rr = countable(next, scope); ok(rr.length, COPY.text0088); next.inventory = { id: B.id('inv'), scope, startedAt: new Date(runtime.now()).toISOString(), rows: rr.map(r => ({ stock: r.id, product: r.product, place: r.place, count: null, quality: 'exact', expected: r.qty, rev: r.rev })) }; return next; }
        function countConflicts(s) {
            if (!s.inventory)
                return [];
            const result = s.inventory.rows.filter(r => s.stocks.find(x => x.id === r.stock)?.rev !== r.rev).map(r => r.stock);
            for (const r of countable(s, s.inventory.scope))
                if (!s.inventory.rows.some(x => x.stock === r.id))
                    result.push(r.id);
            return result;
        }
        function refreshCount(s) { const next = B.copy(s), inv = next.inventory; ok(inv, COPY.text0089); inv.rows = countable(next, inv.scope).map(r => { const old = inv.rows.find(x => x.stock === r.id); return old && old.rev === r.rev ? old : { stock: r.id, product: r.product, place: r.place, count: null, quality: 'exact', expected: r.qty, rev: r.rev }; }); return next; }
        function closeCount(s) {
            const next = B.copy(s), inv = next.inventory;
            ok(inv, COPY.text0089);
            ok(inv.rows.every(r => r.count !== null), COPY.text0090);
            ok(!countConflicts(next).length, COPY.text0091);
            const changes = [];
            for (const row of inv.rows) {
                const r = next.stocks.find(x => x.id === row.stock), before = B.copy(r);
                r.qty = row.count;
                r.quality = row.quality;
                r.rev++;
                changes.push({ id: r.id, before, after: B.copy(r) });
            }
            next.archives.push({ ...inv, closedAt: new Date(runtime.now()).toISOString() });
            next.events.push({ id: B.id('event'), type: 'inventory', label: COPY.text0029, at: new Date(runtime.now()).toISOString(), changes, inventory: inv.id });
            next.inventory = null;
            return next;
        }
        function createMaterial(s, data) {
            const name = String(data.name || '').trim(), variant = String(data.variant || '').trim(), size = String(data.size || '').trim();
            ok(name, COPY.text0092);
            ok(variant, COPY.text0093);
            const found = s.products.find(p => normalize(p.name) === normalize(name) && normalize(p.variant) === normalize(variant) && normalize(p.size || '') === normalize(size));
            if (found)
                return { state: B.copy(s), id: found.id, existing: true };
            ok([COPY.text0633, 'l', 'kg', COPY.text0634].includes(data.unit), COPY.text0094);
            ok(Number.isFinite(data.pack) && data.pack > 0, COPY.text0095);
            if ([COPY.text0633, COPY.text0634].includes(data.unit))
                ok(Number.isInteger(data.pack), COPY.text0096);
            valid(data.pack, data.unit);
            ok(s.groups.some(x => x.id === data.group), COPY.text0035);
            ok(s.places.some(x => x.id === data.place), COPY.text0097);
            if (data.to)
                ok(s.places.some(x => x.id === data.to) && data.to !== data.place, COPY.text0098);
            const next = B.copy(s), pid = B.id('product'), sid = B.id('stock');
            const p = { id: pid, name, variant, size, code: nextMaterialCode(next), family: data.family, group: data.group, shape: data.shape, unit: data.unit, pack: data.pack, packageKind: data.packageKind || COPY.text0643, photo: data.photo || null, route: { stock: sid, to: data.to || null }, mode: 'exact', min: null, target: null, price: null, vendor: COPY.text0041 };
            const r = { id: sid, product: pid, place: data.place, qty: null, quality: 'unknown', opened: false, rev: 0, state: 'reserve', unbookedSetup: data.qty === null };
            next.products.push(p);
            next.stocks.push(r);
            next.events.push({ id: B.id('event'), type: 'capture', label: COPY.text0042, at: new Date(runtime.now()).toISOString(), changes: [], product: pid });
            if (data.qty !== null) {
                valid(data.qty, p.unit, true);
                r.qty = B.round(data.qty);
                r.quality = 'exact';
            }
            return { state: next, id: p.id, existing: false };
        }
        function parseAmount(text, unit) { const raw = String(text).trim(); ok(/^\d+(?:[.,]\d+)?$/.test(raw), COPY.text0079); const n = Number(raw.replace(',', '.')); valid(n, unit === 'ml' ? COPY.text0633 : unit, true); return unit === 'ml' ? B.round(n / 1000) : n; }
        function needs(s) {
            return s.products.flatMap(p => {
                if (p.min === null)
                    return [];
                const t = reserveTotal(s, p.id);
                if (t.unknown || t.estimated)
                    return [{ product: p.id, check: true, qty: null }];
                const n = t.known + B.incoming(s, p.id);
                return n <= p.min ? [{ product: p.id, check: false, qty: B.round(Math.max(0, Math.ceil((p.target - n) / p.pack) * p.pack)) }] : [];
            });
        }
        return { ...B, reserves, reserveTotal, issue, undo, route, receipt, resolveLine, startCount, count, countConflicts, refreshCount, closeCount, createMaterial, parseAmount, needs };
    })();
    /* V5: compact controls and explicit remembered supplier mappings. */
    const CompactModel = (() => {
        const B = TouchModel;
        const ok = (v, msg) => {
            if (!v)
                throw Error(msg);
        };
        const norm = v => String(v ?? '').normalize('NFKC').trim().toLocaleLowerCase('de-DE').replace(/\s+/g, ' ');
        const groupKey = v => norm(v).replace(/[\s_\-–—]+/g, '');
        const identity = p => JSON.stringify([norm(p.name), norm(p.variant), norm(p.size), p.unit]);
        const mappingKey = l => JSON.stringify([l.supplier, l.sku.trim()]);
        const fingerprint = l => JSON.stringify([identity(l), l.pack]);
        function defaultSteps(p) { return p.steps || runtime.defaults()?.stepsByUnit?.[p.unit] || []; }
        function steps(s, pid) {
            const p = B.product(s, pid), r = s.stocks.find(r => r.id === p?.route?.stock);
            if (!r || r.qty === null || r.quality !== 'exact')
                return [];
            return (p.steps || defaultSteps(p)).filter(n => n > 0 && n <= r.qty);
        }
        function settings(s, pid, data) {
            const next = B.copy(s), p = B.product(next, pid);
            ok(p, COPY.text0099);
            const min = data.min, target = data.target;
            for (const n of [min, target])
                if (n !== null)
                    B.parseAmount(String(n), p.unit);
            ok(min === null || target === null || target >= min, COPY.text0100);
            ok(Array.isArray(data.steps) && data.steps.length >= 1 && data.steps.length <= 12, COPY.text0101);
            const sorted = [...new Set(data.steps)].sort((a, b) => a - b);
            for (const n of sorted) {
                B.parseAmount(String(n), p.unit);
                ok(n > 0, COPY.text0102);
            }
            p.min = min;
            p.target = target;
            p.steps = sorted;
            return next;
        }
        function findGroup(s, name) {
            const key = groupKey(name);
            const direct = s.groups.find(g => groupKey(g.name) === key || (g.shortName && groupKey(g.shortName) === key));
            if (direct)
                return direct;
            const alias = s.categoryAliases.find(a => a.key === key);
            return alias ? s.groups.find(g => g.id === alias.group) : null;
        }
        function addGroup(s, name) { ok(norm(name), COPY.text0033); ok(!findGroup(s, name), COPY.text0103); return B.addGroup(s, name.trim()); }
        function ensureGroup(s, name) {
            const existing = findGroup(s, name);
            if (existing)
                return { state: B.copy(s), group: existing.id, created: false };
            const next = addGroup(s, name);
            return { state: next, group: next.groups.at(-1).id, created: true };
        }
        function createMaterial(s, data) {
            const found = s.products.find(p => identity(p) === identity(data));
            if (found)
                return { state: B.copy(s), id: found.id, existing: true };
            const conflict = s.products.find(p => norm(p.name) === norm(data.name) && norm(p.variant) === norm(data.variant) && norm(p.size) === norm(data.size));
            ok(!conflict, COPY.text0104);
            const out = B.createMaterial(s, data);
            if (!out.existing)
                out.state.products.find(p => p.id === out.id).steps = defaultSteps(data);
            return out;
        }
        function confirmImport(s, did, { groupId = null, groupName = '', productId = null, zeroConfirmed = false } = {}) {
            let next = B.copy(s), d = next.imports.find(d => d.id === did);
            ok(d && !d.booked, COPY.text0105);
            const line = d.line;
            let item = productId ? B.product(next, productId) : next.products.find(p => identity(p) === identity(line));
            if (productId) {
                ok(item, COPY.text0099);
                ok(item.unit === line.unit, COPY.text0106);
            }
            let selectedGroup = groupId;
            if (item)
                selectedGroup = item.group;
            else if (groupId)
                ok(next.groups.some(g => g.id === groupId), COPY.text0035);
            else {
                const result = ensureGroup(next, groupName || line.proposedGroup);
                next = result.state;
                selectedGroup = result.group;
            }
            if (!item) {
                const made = createMaterial(next, { name: line.name, variant: line.variant, size: line.size, unit: line.unit, pack: line.pack, packageKind: COPY.text0644, shape: line.shape, family: line.family, group: selectedGroup, place: runtime.defaults()?.receiptPlace, to: runtime.defaults()?.destinationByFamily?.[line.family] || null, qty: zeroConfirmed ? 0 : null });
                next = made.state;
                item = B.product(next, made.id);
            }
            const existingMap = next.mappings.find(m => m.key === mappingKey(line));
            ok(!existingMap || existingMap.product === item.id, COPY.text0107);
            item.packageSizes = [...new Set([...(item.packageSizes || [item.pack]), line.pack])].sort((a, b) => a - b);
            item.mixedPacks = item.packageSizes.length > 1;
            const remembered = { key: mappingKey(line), fingerprint: fingerprint(line), product: item.id, pack: line.pack, unit: line.unit, confirmed: true };
            if (existingMap)
                Object.assign(existingMap, remembered);
            else
                next.mappings.push(remembered);
            const alias = next.categoryAliases.find(a => a.key === groupKey(line.proposedGroup));
            if (alias)
                ok(alias.group === item.group, COPY.text0108);
            else
                next.categoryAliases.push({ key: groupKey(line.proposedGroup), group: item.group });
            d = next.imports.find(d => d.id === did);
            Object.assign(d.line, { product: item.id, group: item.group, resolved: true, status: 'confirmed' });
            return next;
        }
        function receiveImport(s, did) {
            const next = B.copy(s), d = next.imports.find(d => d.id === did);
            ok(d, COPY.text0109);
            ok(d.kind === 'delivery', COPY.text0110);
            if (d.booked)
                return next;
            ok(d.line.resolved && d.line.product, COPY.text0111);
            const item = B.product(next, d.line.product), stock = next.stocks.find(r => r.id === item.route.stock);
            ok(d.line.unit === item.unit, COPY.text0112);
            ok(stock && stock.qty !== null && stock.quality === 'exact', COPY.text0113);
            const result = B.receipt(next, [{ product: item.id, stock: stock.id, qty: d.line.qty }], 'import:' + d.id);
            const booked = result.imports.find(x => x.id === did);
            booked.booked = true;
            booked.event = result.events.at(-1).id;
            result.events.at(-1).importId = did;
            return result;
        }
        function undo(s, eid) {
            const next = B.undo(s, eid);
            const doc = next.imports.find(d => d.event === eid);
            if (doc)
                doc.reversed = true;
            return next;
        }
        function needs(s) {
            return s.products.flatMap(p => {
                if (p.min === null)
                    return [];
                const t = B.reserveTotal(s, p.id);
                if (t.unknown || t.estimated)
                    return [{ product: p.id, check: true, qty: null }];
                const n = t.known + B.incoming(s, p.id);
                if (n > p.min)
                    return [];
                if (p.target === null)
                    return [{ product: p.id, check: true, qty: null, reason: COPY.text0114 }];
                return [{ product: p.id, check: false, qty: B.round(Math.max(0, Math.ceil((p.target - n) / p.pack) * p.pack)) }];
            });
        }
        return { ...B, steps, defaultSteps, settings, findGroup, addGroup, ensureGroup, createMaterial, confirmImport, receiveImport, undo, needs, groupKey, identity };
    })();
    /* UI projection without physical printer or camera connection. */
    const QRModel = (() => {
        const B = CompactModel;
        const ok = (v, message) => {
            if (!v)
                throw Error(message);
        };
        const stock = (s, id) => s.stocks.find(r => r.id === id);
        const matches = (s, run) => run.guards.every(g => stock(s, g.id)?.rev === g.rev);
        function quick(s, pid, n, key, runId, route) {
            const signature = JSON.stringify({ kind: 'quick', pid, n, runId, route });
            const prior = s.commands.find(c => c.key === key);
            if (prior) {
                ok(prior.signature === signature, COPY.text0062);
                return B.copy(s);
            }
            const source = stock(s, route?.stock), item = B.product(s, pid);
            ok(item && source && source.product === pid && (source.state === 'reserve' || route.kind === 'consumption' && source.state === 'in_use'), COPY.text0115);
            const existing = s.quickRuns.find(r => r.id === runId);
            if (existing) {
                ok(existing.product === pid && existing.stock === route.stock && existing.to === route.to, COPY.text0116);
                ok(matches(s, existing), COPY.text0117);
            }
            const transient = B.copy(s), original = B.copy(B.product(s, pid).route);
            B.product(transient, pid).route = { ...route };
            const next = B.issue(transient, pid, n, key);
            B.product(next, pid).route = original;
            next.commands.at(-1).signature = signature;
            const e = next.events.at(-1);
            e.quickRun = runId;
            let run = next.quickRuns.find(r => r.id === runId);
            if (!run) {
                run = { id: runId, product: pid, stock: route.stock, to: route.to, events: [], total: 0, guards: [] };
                next.quickRuns.push(run);
            }
            run.events.push(e.id);
            run.total = B.round(run.total + n);
            run.guards = e.changes.map(c => ({ id: c.id, rev: c.after.rev }));
            return next;
        }
        function undoQuick(s, runId) {
            const next = B.copy(s), run = next.quickRuns.find(r => r.id === runId);
            ok(run && run.events.length, COPY.text0118);
            ok(matches(next, run), COPY.text0072);
            const eid = run.events.at(-1), e = next.events.find(e => e.id === eid);
            ok(e && !next.events.some(x => x.reverses === eid), COPY.text0119);
            const changes = [];
            for (const c of e.changes) {
                const r = stock(next, c.id);
                ok(r && r.qty !== null && r.quality === 'exact', COPY.text0120);
                const delta = B.round(c.after.qty - (c.before?.qty ?? 0));
                const quantity = B.round(r.qty - delta);
                ok(quantity >= 0, COPY.text0121);
                const before = B.copy(r);
                r.qty = quantity;
                r.rev++;
                changes.push({ id: r.id, before, after: B.copy(r) });
            }
            next.events.push({ id: B.id('event'), type: 'reverse', label: COPY.text0122, product: run.product, qty: e.qty, at: new Date(runtime.now()).toISOString(), reverses: e.id, changes, quickRun: runId });
            run.events.pop();
            run.total = B.round(run.total - e.qty);
            run.guards = changes.map(c => ({ id: c.id, rev: c.after.rev }));
            return next;
        }
        function ensureLabel(s, kind, target) {
            ok(['stock', 'group', 'place', 'floor', 'building'].includes(kind), COPY.text0123);
            const next = B.copy(s);
            if (kind === 'stock') {
                const row = stock(next, target);
                ok(row && row.state !== 'process' && B.product(next, row.product), COPY.text0124);
            }
            else if (kind === 'group')
                ok(next.groups.some(g => g.id === target), COPY.text0035);
            else if (kind === 'place')
                ok(next.places.some(p => p.id === target), COPY.text0125);
            else if (kind === 'building')
                ok(target === 'all', COPY.text0126);
            else
                ok(next.floors.some(f => f.id === target), COPY.text0127);
            const existing = next.labels.find(l => l.kind === kind && l.target === target);
            if (existing)
                return { state: next, label: existing };
            const label = { id: B.id('label'), kind, target, code: null, createdAt: new Date(runtime.now()).toISOString() };
            next.labels.push(label);
            return { state: next, label };
        }
        function labelTarget(s, code) {
            const l = s.labels.find(l => l.code === String(code).trim());
            ok(l, COPY.text0128);
            if (l.kind === 'group') {
                const group = s.groups.find(g => g.id === l.target);
                ok(group, COPY.text0129);
                return { kind: 'group', group: group.id, label: l };
            }
            if (l.kind === 'building')
                return { kind: 'building', target: 'all', scope: 'all', label: l };
            if (l.kind === 'place' || l.kind === 'floor') {
                ok((l.kind === 'place' ? s.places : s.floors).some(p => p.id === l.target), COPY.text0130);
                return { kind: l.kind, target: l.target, scope: l.kind + ':' + l.target, label: l };
            }
            const row = stock(s, l.target), p = row && B.product(s, row.product);
            ok(row && p && row.state !== 'process', COPY.text0131);
            return { kind: 'stock', stock: row.id, product: p.id, label: l };
        }
        function print(s, selections, key) {
            const prior = s.printJobs.find(j => j.key === key);
            if (prior) {
                ok(JSON.stringify(prior.selections) === JSON.stringify(selections), COPY.text0132);
                return B.copy(s);
            }
            ok(selections.length > 0, COPY.text0133);
            let next = B.copy(s);
            const ids = [];
            for (const entry of selections) {
                const result = ensureLabel(next, entry.kind, entry.target);
                next = result.state;
                if (!ids.includes(result.label.id))
                    ids.push(result.label.id);
            }
            next.printJobs.push({ id: B.id('print'), key, selections: B.copy(selections), labels: ids, status: 'assigned', createdAt: new Date(runtime.now()).toISOString() });
            return next;
        }
        function steps(s, pid, sourceId) {
            if (!sourceId)
                return B.steps(s, pid);
            const next = B.copy(s), p = B.product(next, pid), r = stock(next, sourceId);
            ok(p && r && r.product === pid && r.state !== 'process', COPY.text0115);
            p.route.stock = sourceId;
            return B.steps(next, pid);
        }
        return { ...B, quick, undoQuick, ensureLabel, labelTarget, print, steps };
    })();
    /* Explicit quick amounts and consistent reversal. */
    const MotionModel = (() => {
        const B = QRModel;
        const ok = (value, message) => {
            if (!value)
                throw Error(message);
        };
        function quickAmounts(p) { return p.quickAmounts || runtime.defaults()?.quickAmountsByUnit?.[p.unit] || []; }
        function settings(s, pid, data) {
            const next = B.settings(s, pid, data), p = B.product(next, pid), values = data.quickAmounts || quickAmounts(p);
            ok(Array.isArray(values) && values.length >= 1 && values.length <= 3, COPY.text0134);
            ok(new Set(values).size === values.length, COPY.text0135);
            for (const n of values) {
                B.parseAmount(String(n), p.unit);
                ok(n > 0, COPY.text0136);
            }
            p.quickAmounts = [...values];
            return next;
        }
        function undo(s, eid) {
            const event = s.events.find(e => e.id === eid);
            if (event?.type === 'issue' && event.quickRun) {
                const run = s.quickRuns.find(r => r.id === event.quickRun);
                ok(run?.events.at(-1) === eid, COPY.text0137);
                return B.undoQuick(s, event.quickRun);
            }
            return B.undo(s, eid);
        }
        function ensureLabel(s, kind, target) { const out = B.ensureLabel(s, kind, target); out.label.scope = kind === 'stock' ? 'stock-total' : 'group'; return out; }
        return { ...B, quickAmounts, settings, undo, ensureLabel };
    })();
    /* V9 uses the authenticated identity and permissions supplied by the host. */
    const InsightModel = (() => {
        const B = MotionModel;
        const ok = (v, m) => {
            if (!v)
                throw Error(m);
        };
        const reasons = [['missed-issue', COPY.text0138], ['missed-receipt', COPY.text0139], ['count-correction', COPY.text0140], ['pack-unit', COPY.text0645], ['loss', COPY.text0646], ['unknown', COPY.text0141]];
        function person(s, id) { return s.people.find(p => p.id === id) || null; }
        function snapshot(s, row) { const p = B.product(s, row.product), stock = s.stocks.find(x => x.id === row.stock); return { name: p.name, variant: p.variant, size: p.size, unit: p.unit, packageKind: p.packageKind, pack: p.pack, placeName: s.places.find(x => x.id === row.place)?.name || COPY.text0142, expectedQuality: stock?.quality || 'unknown', unitPrice: Number.isFinite(p.price) && p.price >= 0 ? p.price : null, currency: 'EUR', priceSource: COPY.text0143 }; }
        function startCount(s, scope) { const next = B.startCount(s, scope); next.inventory.rows = next.inventory.rows.map(row => ({ ...row, ...snapshot(next, row), originalExpected: row.expected, basisChanges: [] })); return next; }
        function count(s, index, n, quality = 'exact', expectedRev = null) {
            const line = s.inventory?.rows[index], stock = s.stocks.find(x => x.id === line?.stock);
            ok(line && stock, COPY.text0021);
            ok(line.rev === stock.rev, COPY.text0144);
            const next = B.count(s, index, n, quality, expectedRev), row = next.inventory.rows[index];
            if (!row.unit)
                Object.assign(row, snapshot(s, line));
            row.expectedQuality = stock.quality;
            row.countToken = B.id('count');
            return next;
        }
        function refreshCount(s) {
            const before = s.inventory, oldRows = before?.rows || [], next = B.refreshCount(s);
            next.inventory.rows = next.inventory.rows.map(row => {
                const old = oldRows.find(x => x.stock === row.stock);
                if (old && row.rev === old.rev)
                    return row;
                return { ...row, ...snapshot(next, row), originalExpected: old && Object.hasOwn(old, COPY.text0647) ? old.originalExpected : old?.expected ?? null, basisChanges: [...(old?.basisChanges || []), { expectedBefore: old?.expected ?? null, expectedAfter: row.expected, at: new Date(runtime.now()).toISOString() }] };
            });
            return next;
        }
        function closeCount(s) { const next = B.closeCount(s); return next; }
        function attribute(before, after, personId) {
            const actor = person(after, personId);
            ok(actor, COPY.text0145);
            const next = B.copy(after), stamp = { id: actor.id, name: actor.name }, now = new Date(runtime.now()).toISOString();
            const oldEvents = new Map(before.events.map(e => [e.id, e]));
            for (const e of next.events) {
                if (!oldEvents.has(e.id))
                    e.actor = { ...stamp };
                else if (oldEvents.get(e.id).actor)
                    e.actor = B.copy(oldEvents.get(e.id).actor);
                else
                    delete e.actor;
            }
            if (next.inventory) {
                const old = before.inventory?.id === next.inventory.id ? before.inventory : null;
                if (!old)
                    next.inventory.startedBy = { ...stamp };
                else if (old.startedBy)
                    next.inventory.startedBy = B.copy(old.startedBy);
                for (const row of next.inventory.rows) {
                    const prev = old?.rows.find(x => x.stock === row.stock);
                    if (row.count !== null && (!prev || prev.countToken !== row.countToken || prev.count !== row.count || prev.quality !== row.quality || prev.rev !== row.rev)) {
                        row.countedBy = { ...stamp };
                        row.countedAt = now;
                        next.events.push({ id: B.id('event'), type: 'count', label: prev?.count !== null && prev?.count !== undefined ? COPY.text0140 : COPY.text0648, at: now, actor: { ...stamp }, inventory: next.inventory.id, stock: row.stock, product: row.product, qty: row.count, previousCount: prev?.count ?? null, changes: [] });
                    }
                }
            }
            for (const archive of next.archives)
                if (!before.archives.some(a => a.id === archive.id))
                    archive.closedBy = { ...stamp };
            for (const note of next.annotations)
                if (!before.annotations?.some(x => x.id === note.id)) {
                    note.actor = { ...stamp };
                    note.at = now;
                }
            return next;
        }
        function setReason(s, inventoryId, stockId, code) { ok(reasons.some(x => x[0] === code), COPY.text0146); const next = B.copy(s), inv = next.inventory?.id === inventoryId ? next.inventory : next.archives.find(x => x.id === inventoryId), row = inv?.rows.find(x => x.stock === stockId); ok(row && row.count !== null, COPY.text0089); next.annotations.push({ id: B.id('note'), inventory: inventoryId, stock: stockId, code, count: row.count, rev: row.rev, countToken: row.countToken || null, at: new Date(runtime.now()).toISOString() }); return next; }
        function reasonFor(s, id, row) { return [...s.annotations].reverse().find(n => n.inventory === id && n.stock === row.stock && n.count === row.count && n.rev === row.rev && (n.countToken || null) === (row.countToken || null)) || null; }
        function analysis(s, id, personId) {
            const actor = person(s, personId);
            ok(actor, COPY.text0147);
            const inv = s.inventory?.id === id ? s.inventory : s.archives.find(x => x.id === id);
            ok(inv, COPY.text0148);
            const active = inv === s.inventory, conflicts = active ? B.countConflicts(s) : [];
            const missing = active ? conflicts.filter(stock => !inv.rows.some(r => r.stock === stock)).map(stock => s.stocks.find(r => r.id === stock)).filter(Boolean).map(r => { const row = { stock: r.id, product: r.product, place: r.place, expected: r.qty, rev: r.rev, count: null, quality: 'exact', addedDuringCount: true }; return { ...row, ...snapshot(s, row) }; }) : [];
            const rows = [...inv.rows, ...missing].map(r => {
                const p = B.product(s, r.product), known = Number.isFinite(r.expected) && r.expectedQuality === 'exact', counted = Number.isFinite(r.count), exact = r.quality === 'exact', conflict = conflicts.includes(r.stock), delta = known && counted && exact && !conflict ? B.round(r.count - r.expected) : null, note = reasonFor(s, id, r), status = conflict ? 'conflict' : !counted ? 'open' : delta === null ? 'basis' : delta === 0 ? 'match' : delta < 0 ? 'less' : 'more';
                const unitPrice = Number.isFinite(r.unitPrice) && r.unitPrice >= 0 ? r.unitPrice : null, value = actor.permissions.inventoryValues && delta !== null && unitPrice !== null ? Math.round(delta * unitPrice * 100) / 100 : null;
                return { ...r, name: r.name || p?.name || COPY.text0149, variant: r.variant || p?.variant || '', unit: r.unit || p?.unit || '', placeName: r.placeName || s.places.find(x => x.id === r.place)?.name || COPY.text0142, delta, status, note, noteLabel: note ? reasons.find(x => x[0] === note.code)?.[1] : null, value, ...(!actor.permissions.inventoryValues ? { unitPrice: null } : {}), unexplained: ['less', 'more', 'basis'].includes(status) && (!note || note.code === 'unknown') };
            });
            const tally = k => rows.filter(r => r.status === k).length, deltaRows = rows.filter(r => ['less', 'more'].includes(r.status)), units = {};
            for (const row of rows)
                if (row.delta !== null) {
                    units[row.unit] ||= { shortage: 0, surplus: 0 };
                    units[row.unit][row.delta < 0 ? 'shortage' : 'surplus'] = B.round(units[row.unit][row.delta < 0 ? 'shortage' : 'surplus'] + Math.abs(row.delta));
                }
            const values = actor.permissions.inventoryValues ? { shortage: Math.round(rows.reduce((a, r) => a + (r.value !== null && r.value < 0 ? -r.value : 0), 0) * 100) / 100, surplus: Math.round(rows.reduce((a, r) => a + (r.value !== null && r.value > 0 ? r.value : 0), 0) * 100) / 100, missing: deltaRows.filter(r => r.value === null).length } : null;
            const projected = B.copy(s);
            if (active)
                for (const row of rows) {
                    const stock = projected.stocks.find(x => x.id === row.stock);
                    if (stock && row.count !== null && !conflicts.includes(row.stock)) {
                        stock.qty = row.count;
                        stock.quality = row.quality;
                    }
                }
            const needs = B.needs(projected).filter(n => rows.some(r => r.product === n.product));
            return { id: inv.id, scope: inv.scope, active, startedAt: inv.startedAt, closedAt: inv.closedAt, startedBy: inv.startedBy, closedBy: inv.closedBy, rows, total: rows.length, match: tally('match'), less: tally('less'), more: tally('more'), basis: tally('basis'), open: tally('open'), conflicts: tally('conflict'), unexplained: rows.filter(r => r.unexplained).length, units, values, needs, canClose: active && rows.every(r => r.status !== 'open' && r.status !== 'conflict') && !conflicts.length };
        }
        function visibleEvents(s, id) { const actor = person(s, id); ok(actor, COPY.text0147); return s.events.filter(e => actor.permissions.teamHistory || e.actor?.id === id); }
        return { ...B, person, startCount, count, refreshCount, closeCount, attribute, setReason, reasonFor, analysis, visibleEvents, reasons };
    })();
    /* Read-only dashboard projection. All booking commands remain in InsightModel. */
    const DashboardModel = (() => {
        const B = InsightModel;
        const pending = ['basis', 'open', 'conflict'];
        function analysis(s, id, viewer) {
            const r = B.analysis(s, id, viewer);
            r.rows = r.rows.map(row => ({ ...row, unexplained: ['less', 'more'].includes(row.status) && (!row.note || row.note.code === 'unknown') }));
            r.unexplained = r.rows.filter(row => row.unexplained).length;
            return r;
        }
        function firstRecorded(row) { return row.status === 'basis' && row.quality === 'exact' && Number.isFinite(row.count) && (!Number.isFinite(row.expected) || row.expectedQuality === 'unknown'); }
        function reportRows(report, filter = 'all') {
            return report.rows.filter(r => {
                if (filter === 'all')
                    return true;
                if (filter === 'counted')
                    return Number.isFinite(r.count);
                if (filter === 'first')
                    return firstRecorded(r);
                if (filter === 'estimate')
                    return r.status === 'basis' && !firstRecorded(r);
                if (filter === 'open' || filter === 'conflict')
                    return r.status === filter;
                if (['match', 'less', 'more'].includes(filter))
                    return r.status === filter;
                if (filter === 'different')
                    return ['less', 'more'].includes(r.status);
                if (filter === 'pending')
                    return pending.includes(r.status);
                if (filter === 'unexplained')
                    return r.unexplained;
                if (filter === 'explained')
                    return ['less', 'more', 'basis'].includes(r.status) && !!r.note && r.note.code !== 'unknown';
                if (filter.startsWith('group:'))
                    return r.dashboardGroup === decodeURIComponent(filter.slice(6));
                if (filter.startsWith('reason:'))
                    return r.note?.code === filter.slice(7) && ['less', 'more', 'basis'].includes(r.status);
                if (filter.startsWith('unit:')) {
                    const [, status, ...encoded] = filter.split(':');
                    return r.status === status && r.unit === decodeURIComponent(encoded.join(':'));
                }
                return false;
            });
        }
        function dashboard(s, id, viewer) {
            const report = analysis(s, id, viewer);
            report.rows = report.rows.map(r => ({ ...r, dashboardGroup: B.product(s, r.product)?.group || 'unassigned' }));
            const segments = [{ key: 'match', label: COPY.text0649, n: report.match, tone: 'mint' }, { key: 'different', label: COPY.text0650, n: report.less + report.more, tone: 'amber' }, { key: 'pending', label: COPY.text0150, n: report.basis + report.open + report.conflicts, tone: 'slate' }];
            const matchPercent = report.total ? report.match / report.total * 100 : null;
            const productIds = s.products.map(p => p.id);
            const needs = B.needs(s);
            const stock = productIds.map(pid => {
                const p = B.product(s, pid), qty = B.reserveTotal(s, pid), min = Number.isFinite(p?.min) ? p.min : null, incoming = B.incoming(s, pid);
                const status = qty.unknown || qty.estimated ? 'unknown' : min === null ? 'unset' : qty.known <= min ? 'low' : 'good';
                const need = needs.find(n => n.product === pid) || null;
                const level = !qty.unknown && !qty.estimated && qty.known === 0 ? 'empty' : status === 'low' ? (qty.known === min ? 'minimum' : 'low') : status;
                const action = status === 'unknown' ? 'count' : status === 'unset' ? 'minimum' : status === 'low' ? (need?.check ? 'target' : need?.qty > 0 ? 'need' : incoming > 0 ? 'delivery' : 'material') : 'material';
                return { id: pid, name: p?.name || COPY.text0149, variant: p?.variant || '', size: p?.size || '', unit: p?.unit || '', min, target: p?.target ?? null, pack: p?.pack ?? null, known: qty.known, unknown: qty.unknown, estimated: qty.estimated, incoming, status, level, action, need };
            });
            const coverage = [['good', COPY.text0651, 'mint'], ['low', COPY.text0652, 'amber'], ['unknown', COPY.text0151, 'slate'], ['unset', COPY.text0653, 'lilac']].map(([key, label, tone]) => ({ key, label, tone, n: stock.filter(r => r.status === key).length }));
            const groups = [...new Set(report.rows.map(r => r.dashboardGroup))].map(key => { const rows = report.rows.filter(r => r.dashboardGroup === key); return { key, name: s.groups.find(g => g.id === key)?.name || COPY.text0654, total: rows.length, match: rows.filter(r => r.status === 'match').length, different: rows.filter(r => ['less', 'more'].includes(r.status)).length, pending: rows.filter(r => pending.includes(r.status)).length }; }).sort((a, b) => (b.different + b.pending) - (a.different + a.pending) || a.name.localeCompare(b.name, 'de'));
            const differences = Object.entries(report.units).filter(([, v]) => v.shortage || v.surplus).map(([unit, v]) => ({ unit, ...v, max: Math.max(v.shortage, v.surplus), less: report.rows.filter(r => r.unit === unit && r.status === 'less').length, more: report.rows.filter(r => r.unit === unit && r.status === 'more').length }));
            const causeRows = report.rows.filter(r => ['less', 'more'].includes(r.status));
            const reasons = B.reasons.filter(([key]) => key !== 'unknown').map(([key, label]) => ({ key, label, n: causeRows.filter(r => r.note?.code === key).length })).filter(x => x.n);
            const rank = { empty: 0, low: 1, minimum: 1, unknown: 2, unset: 3, good: 4 };
            const attention = stock.filter(x => x.status !== 'good').sort((a, b) => rank[a.level] - rank[b.level] || a.name.localeCompare(b.name, 'de') || a.variant.localeCompare(b.variant, 'de'));
            const review = causeRows.slice().sort((a, b) => Number(b.unexplained) - Number(a.unexplained) || a.name.localeCompare(b.name, 'de'));
            const first = report.rows.filter(firstRecorded), estimates = report.rows.filter(r => r.status === 'basis' && !firstRecorded(r));
            return { report, segments, matchPercent, stock, coverage, groups, differences, reasons, causeRows, review, attention, first, estimates, counted: report.rows.filter(r => Number.isFinite(r.count)).length, explained: causeRows.filter(r => r.note && r.note.code !== 'unknown').length, unexplained: report.unexplained };
        }
        return { ...B, analysis, dashboard, reportRows, firstRecorded };
    })();
    /* Commercial projection. Legal inventory valuation remains a separate host port. */
    const BusinessModel = (() => {
        const B = DashboardModel;
        const ok = (x, m) => {
            if (!x)
                throw Error(m);
        }, cents = n => Math.round((n + Number.EPSILON) * 100) / 100;
        const units = { l: ['volume', 1], ml: ['volume', .001], kg: ['mass', 1], g: ['mass', .001] };
        function factor(from, to) {
            if (from === to)
                return 1;
            ok(units[from] && units[to] && units[from][0] === units[to][0], COPY.text0152);
            return units[from][1] / units[to][1];
        }
        function comparable(s, a, b) {
            if (a.id === b.id)
                return true;
            const key = s.commercial.groups[a.id];
            return !!key && key === s.commercial.groups[b.id];
        }
        function maxEK(s, pid, at = new Date(runtime.now()).toISOString()) {
            const p = B.product(s, pid);
            ok(p, COPY.text0153);
            const rows = s.commercial.purchases.flatMap(row => {
                const source = B.product(s, row.product);
                if (!source || !row.confirmed || row.cancelled || row.currency !== 'EUR' || (!Number.isFinite(Date.parse(row.at)) || Date.parse(row.at) > Date.parse(at)) || !comparable(s, p, source))
                    return [];
                try {
                    const qty = row.qty * factor(row.unit, p.unit);
                    if (!(qty > 0) || !Number.isFinite(row.netTotal) || row.netTotal < 0)
                        return [];
                    return [{ id: row.id, netUnit: row.netTotal / qty, at: row.at, source: row.source, product: row.product }];
                }
                catch {
                    return [];
                }
            }).sort((a, b) => b.netUnit - a.netUnit || Date.parse(b.at) - Date.parse(a.at));
            return rows[0] ? { ...rows[0], unit: p.unit, currency: 'EUR' } : null;
        }
        function purchase(s, row) { const n = B.copy(s); ok(B.product(s, row.product), COPY.text0153); ok(!n.commercial.purchases.some(p => p.id === row.id), COPY.text0154); ok(row.id && row.source && row.currency === 'EUR' && Number.isFinite(Date.parse(row.at)), COPY.text0155); ok(row.confirmed === true && row.cancelled !== true, COPY.text0156); ok(Number.isFinite(row.qty) && row.qty > 0 && Number.isFinite(row.netTotal) && row.netTotal >= 0, COPY.text0157); factor(row.unit, B.product(s, row.product).unit); n.commercial.purchases.push({ ...row }); return n; }
        function config(s, pid, { markup, peer, channel, recipient, priceCheck }) {
            const n = B.copy(s), p = B.product(n, pid);
            ok(p, COPY.text0153);
            ok(Number.isFinite(markup) && markup >= 0 && markup <= 1000, COPY.text0158);
            ok(['email', 'api'].includes(channel), COPY.text0159);
            if (peer !== undefined) {
                if (peer && peer !== pid) {
                    const other = B.product(n, peer);
                    ok(other, COPY.text0160);
                    factor(p.unit, other.unit);
                    const key = n.commercial.groups[peer] || peer;
                    n.commercial.groups[peer] = key;
                    n.commercial.groups[pid] = key;
                }
                else
                    delete n.commercial.groups[pid];
            }
            n.commercial.markup = markup;
            n.commercial.policies[pid] = { channel, recipient: String(recipient || '').trim(), priceCheck: !!priceCheck };
            return n;
        }
        function costing(s, pid, qty, at = new Date(runtime.now()).toISOString()) {
            const basis = maxEK(s, pid, at), markup = s.commercial.markup;
            if (!basis)
                return { qty, unit: B.product(s, pid).unit, ek: null, netCost: null, netSale: null, contribution: null, markup, source: null, at };
            const netCost = cents(qty * basis.netUnit), netSale = cents(qty * basis.netUnit * (1 + markup / 100));
            return { qty, unit: basis.unit, ek: basis.netUnit, netCost, netSale, contribution: cents(netSale - netCost), markup, source: basis.id, at };
        }
        function quick(s, pid, qty, key, run, route, orderId = null) {
            const prior = s.commands.find(c => c.key === key);
            if (prior) {
                const event = s.events.find(e => e.id === prior.event);
                ok((event?.orderId || null) === (orderId || null), COPY.text0161);
                return B.quick(s, pid, qty, key, run, route);
            }
            const next = B.quick(s, pid, qty, key, run, route), e = next.events.at(-1);
            e.costing = costing(s, pid, qty, e.at);
            e.orderId = orderId || null;
            return next;
        }
        function orderSummary(s, orderId, viewer) {
            const person = B.person(s, viewer);
            ok(person, COPY.text0147);
            const all = s.events.filter(e => e.type === 'issue' && e.orderId === orderId), rows = all.map(e => ({ ...e, reversed: s.events.some(r => r.reverses === e.id) })), active = rows.filter(e => !e.reversed);
            if (!person.permissions.inventoryValues) {
                const visibleRows = rows.map(row => {
                    const visible = { ...row };
                    delete visible.costing;
                    return visible;
                });
                return { rows: visibleRows, values: null };
            }
            const unknown = active.filter(e => e.costing?.netCost === null || !e.costing).length, total = k => cents(active.reduce((n, e) => n + (e.costing?.[k] || 0), 0));
            return { rows, values: { netCost: total(COPY.text0655), netSale: total(COPY.text0656), contribution: total('contribution'), unpriced: unknown, realizedProfit: null } };
        }
        function reserveValuation(s, viewer) { ok(B.person(s, viewer)?.permissions.inventoryValues, COPY.text0162); const rows = s.products.map(p => { const qty = B.reserveTotal(s, p.id), basis = maxEK(s, p.id); return { product: p.id, qty: qty.unknown || qty.estimated ? null : qty.known, unit: p.unit, ek: basis?.netUnit ?? null, source: basis?.id ?? null, value: qty.unknown || qty.estimated || !basis ? null : cents(qty.known * basis.netUnit) }; }); return { rows, knownTotal: cents(rows.reduce((a, r) => a + (r.value || 0), 0)), unpriced: rows.filter(r => r.value === null).length, balanceValue: null }; }
        function policy(s, pid) { return s.commercial.policies[pid] || { channel: 'email', recipient: '', priceCheck: false }; }
        function procurement(s, pid) { const p = B.product(s, pid), reserve = B.reserveTotal(s, pid), incoming = B.incoming(s, pid), config = policy(s, pid), need = B.needs(s).find(n => n.product === pid); let state = reserve.unknown || reserve.estimated ? 'count' : incoming > 0 && !need ? 'ordered' : p.min === null || p.target === null ? 'configure' : need?.qty > 0 ? (config.priceCheck ? 'quote' : 'need') : 'none'; const open = s.commercial.drafts.find(x => x.product === pid && x.status === 'draft'); return { product: pid, reserve, incoming, config, need, state, draft: open || null }; }
        function draft(s, pid, kind, offerId = null) {
            const q = procurement(s, pid), n = B.copy(s);
            ok(['order', 'quote'].includes(kind), COPY.text0163);
            ok(!['count', 'ordered', 'configure', 'none'].includes(q.state), COPY.text0164);
            const offer = offerId ? n.commercial.offers.find(o => o.id === offerId && o.product === pid) : null;
            if (offerId || kind === 'order' && q.config.priceCheck) {
                ok(offer && Date.parse(offer.validUntil) > Date.parse(runtime.now()) && offer.currency === 'EUR' && Number.isFinite(offer.netUnit) && offer.netUnit >= 0, COPY.text0165);
                factor(offer.unit, B.product(n, pid).unit);
            }
            const previous = n.commercial.drafts.find(d => d.product === pid && d.status === 'draft');
            if (previous) {
                if (previous.kind === 'quote' && kind === 'order' && offer) {
                    previous.status = 'superseded';
                }
                else {
                    ok(previous.kind === kind && previous.offerId === (offerId || null), COPY.text0166);
                    ok(previous.qty === q.need.qty, COPY.text0167);
                    return n;
                }
            }
            n.commercial.drafts.push({ id: B.id('draft'), product: pid, qty: q.need.qty, kind, channel: q.config.channel, recipient: q.config.recipient, offerId: offerId || null, status: 'draft', sent: false, at: new Date(runtime.now()).toISOString() });
            return n;
        }
        function freezeCountPrices(n, previous = null) {
            for (const row of n.inventory.rows) {
                const prior = previous?.rows.find(r => r.stock === row.stock && r.calculationPriceFrozen);
                if (prior) {
                    for (const k of [COPY.text0657, COPY.text0658, COPY.text0659, COPY.text0660])
                        row[k] = prior[k];
                }
                else if (!row.calculationPriceFrozen) {
                    const basis = maxEK(n, row.product, n.inventory.startedAt);
                    row.unitPrice = basis?.netUnit ?? null;
                    row.priceEvidence = basis?.id ?? null;
                    row.priceSource = COPY.text0661;
                    row.calculationPriceFrozen = true;
                }
            }
            return n;
        }
        function startCount(s, scope) { return freezeCountPrices(B.startCount(s, scope)); }
        function refreshCount(s, ...args) { return freezeCountPrices(B.refreshCount(s, ...args), s.inventory); }
        function discardDraft(s, id) { const n = B.copy(s), draft = n.commercial.drafts.find(d => d.id === id); ok(draft && draft.status === 'draft' && !draft.sent, COPY.text0168); draft.status = 'discarded'; return n; }
        return { ...B, maxEK, purchase, config, costing, quick, orderSummary, reserveValuation, policy, procurement, draft, startCount, refreshCount, discardDraft };
    })();
    /* Host orchestration. Real commands remain behind the existing app ports. */
    const ConnectedModel = (() => {
        const B = BusinessModel;
        const ok = (v, m) => {
            if (!v)
                throw Error(m);
        };
        function setWorkContext(s, context) {
            const n = B.copy(s);
            if (context) {
                ok(typeof context.orderId === 'string' && context.orderId.trim().length > 0 && context.orderId.length <= 100, COPY.text0169);
                ok(context.extraWorkId === undefined || typeof context.extraWorkId === 'string' && context.extraWorkId.length <= 100, COPY.text0170);
                n.connection.activeWork = { orderId: context.orderId, extraWorkId: context.extraWorkId || null, itemId: context.itemId || null, returnLabel: String(context.returnLabel || COPY.text0171).slice(0, 80) };
            }
            else
                n.connection.activeWork = null;
            return n;
        }
        function linkEvent(n, e, original = null) {
            const origin = original || e;
            if (!origin.orderId)
                return;
            const ctx = n.connection.activeWork?.orderId === origin.orderId ? n.connection.activeWork : null;
            e.orderId = origin.orderId;
            e.extraWorkId = original ? (original.extraWorkId ?? null) : (ctx?.extraWorkId || null);
            e.itemId = original ? (original.itemId ?? null) : (ctx?.itemId || null);
            if (!n.connection.workLinks.some(l => l.eventId === e.id))
                n.connection.workLinks.push({ eventId: e.id, orderId: e.orderId, extraWorkId: e.extraWorkId, status: 'pending', attempts: 0, ack: null });
        }
        function quick(s, pid, qty, key, run, route, orderId = null) {
            if (orderId && !s.commands.some(c => c.key === key))
                ok(!s.connection.activeWork || s.connection.activeWork.orderId === orderId, COPY.text0172);
            const n = B.quick(s, pid, qty, key, run, orderId ? { ...route, kind: 'consumption' } : route, orderId);
            if (n.events.length === s.events.length)
                return n;
            const e = n.events.at(-1);
            if (orderId) { /* Order-bound use consumes material, unlike the default transfer to the workshop. */
                for (const change of e.changes.filter(c => c.id !== route.stock)) {
                    const idx = n.stocks.findIndex(r => r.id === change.id);
                    if (change.before)
                        n.stocks[idx] = B.copy(change.before);
                    else
                        n.stocks.splice(idx, 1);
                }
                e.changes = e.changes.filter(c => c.id === route.stock);
                e.movementKind = 'consumption';
                const q = n.quickRuns.find(r => r.id === run);
                q.guards = e.changes.map(c => ({ id: c.id, rev: c.after.rev }));
                linkEvent(n, e);
            }
            else
                e.movementKind = 'transfer';
            return n;
        }
        function afterUndo(s, n) {
            const e = n.events.at(-1);
            if (!e?.reverses || n.events.length === s.events.length)
                return n;
            const original = n.events.find(x => x.id === e.reverses);
            linkEvent(n, e, original);
            const receipt = n.connection.receipts.find(r => r.eventId === e.reverses && !r.reversed);
            if (receipt) {
                receipt.reversed = true;
                const order = n.orders.find(o => o.id === receipt.orderId), line = order.lines.find(l => l.product === receipt.product);
                line.received = B.round(line.received - receipt.qty);
            }
            return n;
        }
        const undoQuick = (s, id) => afterUndo(s, B.undoQuick(s, id));
        const undo = (s, id) => afterUndo(s, B.undo(s, id));
        function workPayload(s, eventId) { const e = s.events.find(x => x.id === eventId); ok(e && e.orderId, COPY.text0173); return { idempotencyKey: 'material:' + e.id, movementId: e.id, orderId: e.orderId, extraWorkId: e.extraWorkId || null, itemId: e.itemId || null, kind: e.reverses ? 'reversal' : 'consumption', reversesMovementId: e.reverses || null, productId: e.product, quantity: e.qty, unit: B.product(s, e.product).unit, occurredAt: e.at, actorId: e.actor || null }; }
        function linkResult(s, eventId, result) {
            const n = B.copy(s), l = n.connection.workLinks.find(x => x.eventId === eventId);
            ok(l, COPY.text0174);
            if (l.status === 'acknowledged')
                return n;
            l.attempts++;
            if (result?.ok === true && typeof result.reference === 'string' && result.reference.trim()) {
                l.status = 'acknowledged';
                l.ack = result.reference;
            }
            else {
                l.status = 'failed';
                l.ack = null;
            }
            return n;
        }
        function addLocation(s, name, floor, parent = null) { const n = B.copy(s), label = String(name || '').trim().replace(/\s+/g, ' '), par = parent ? n.places.find(p => p.id === parent) : null; ok(label && label.length <= 50, COPY.text0175); ok(!parent || par, COPY.text0176); ok(n.floors.some(f => f.id === floor), COPY.text0031); ok(!par || par.floor === floor, COPY.text0177); ok(!n.places.some(p => p.floor === floor && (p.parent || null) === (parent || null) && p.name.toLocaleLowerCase('de') === label.toLocaleLowerCase('de')), COPY.text0178); n.places.push({ id: B.id('place'), floor, name: label, parent: parent || null }); return n; }
        function placePath(s, id) {
            const bits = [], seen = new Set();
            let p = s.places.find(p => p.id === id);
            const floor = s.floors.find(f => f.id === p?.floor);
            while (p && !seen.has(p.id)) {
                bits.unshift(p.name);
                seen.add(p.id);
                p = s.places.find(x => x.id === p.parent);
            }
            return [floor?.name, ...bits].filter(Boolean).join(' · ');
        }
        const countable = (s, scope) => B.scoped(s, scope).filter(r => r.state !== 'process');
        function createMaterial(s, data) {
            if (!data.inventoryPlace)
                return B.createMaterial(s, data);
            const location = s.places.find(p => p.id === data.place && p.kind !== 'process');
            ok(location, COPY.text0179);
            const existing = data.productId ? B.product(s, data.productId) : null;
            ok(!data.productId || existing, COPY.text0099);
            if (!existing && data.variant === COPY.text0662) {
                const key = value => String(value || '').normalize('NFKC').trim().toLocaleLowerCase('de').replace(/\s+/g, ' ');
                const sameName = s.products.filter(p => key(p.name) === key(data.name));
                ok(!sameName.length || sameName.some(p => p.variant === COPY.text0662), COPY.text0180);
            }
            const result = existing ? { state: B.copy(s), id: existing.id, existing: true } : B.createMaterial(s, { ...data, qty: null });
            const next = result.state;
            if (!existing && result.existing)
                ok(B.product(next, result.id).unit === data.unit, COPY.text0181);
            const rows = next.stocks.filter(r => r.product === result.id && r.place === location.id && r.state !== 'process');
            ok(rows.length <= 1, COPY.text0182);
            if (!rows.length) {
                next.stocks.push({ id: B.id('stock'), product: result.id, place: location.id, qty: null, unbookedSetup: true,
                    quality: 'unknown', opened: false, rev: 0, state: 'reserve' });
            }
            const stock = rows[0] || next.stocks.at(-1);
            if (!s.stocks.some(previous => previous.id === stock.id)) {
                if (s.inventory)
                    stock.createdForInventory = s.inventory.id;
                else if (!countable(s, 'all').length)
                    stock.firstInventoryCapture = true;
            }
            return result;
        }
        function startCount(s, scope) {
            const next = B.startCount(s, scope);
            // The empty-building walkthrough first creates a row, then starts the inventory.
            // Adopt it once and only if it is the sole, explicitly captured provisional row.
            const provisional = next.stocks.filter(stock => stock.firstInventoryCapture === true);
            for (const stock of provisional)
                delete stock.firstInventoryCapture;
            const stock = provisional[0], inv = next.inventory, row = inv.rows[0];
            if (scope === 'all' && inv.rows.length === 1 && provisional.length === 1 &&
                row.stock === stock.id && stock.rev === 0 && stock.qty === null && stock.unbookedSetup) {
                stock.createdForInventory = inv.id;
                row.addedStockInInventory = inv.id;
                inv.startedWithFirstCapture = true;
            }
            return next;
        }
        function countEntryStamp(row) {
            return row.countToken || JSON.stringify([row.count, row.rev, row.countedAt || null, row.countedBy?.id || null]);
        }
        function reopenCount(s, inventoryId, stockId, expectedStamp) {
            ok(s.inventory && s.inventory.id === inventoryId, COPY.text0183);
            const n = B.copy(s), row = n.inventory.rows.find(line => line.stock === stockId);
            ok(row && Number.isFinite(row.count), COPY.text0184);
            ok(countEntryStamp(row) === expectedStamp, COPY.text0185);
            n.events.push({
                id: B.id('event'), type: 'count-reopened', label: COPY.text0186,
                at: new Date(runtime.now()).toISOString(), inventory: inventoryId, stock: stockId,
                product: row.product, place: row.place, previousCount: row.count,
                previousActor: row.countedBy || null, previousAt: row.countedAt || null, changes: []
            });
            row.count = null;
            row.quality = 'exact';
            delete row.countedAt;
            delete row.countedBy;
            delete row.countToken;
            return n;
        }
        function extendInventory(s, scope) {
            ok(s.inventory, COPY.text0025);
            const n = B.copy(s), existing = new Set(n.inventory.rows.map(r => r.stock)), selected = countable(n, scope);
            ok(selected.length, COPY.text0187);
            const unpack = x => x.startsWith('selection:') ? JSON.parse(x.slice(10)) : [x];
            const scopes = [...new Set([...unpack(n.inventory.scope), ...unpack(scope)])];
            n.inventory.scope = scopes.includes('all') ? 'all' : scopes.length === 1 ? scopes[0] : 'selection:' + JSON.stringify(scopes);
            const fresh = B.startCount({ ...n, inventory: null }, n.inventory.scope).inventory;
            for (const row of fresh.rows)
                if (!existing.has(row.stock)) {
                    if (n.stocks.find(stock => stock.id === row.stock)?.createdForInventory === n.inventory.id)
                        row.addedStockInInventory = n.inventory.id;
                    const basis = B.maxEK(n, row.product, n.inventory.startedAt);
                    row.unitPrice = basis?.netUnit ?? null;
                    row.priceEvidence = basis?.id ?? null;
                    row.priceSource = COPY.text0661;
                    row.calculationPriceFrozen = true;
                    n.inventory.rows.push(row);
                }
            return n;
        }
        function submitPurchase(s, draftId) {
            const n = B.copy(s), d = n.commercial.drafts.find(x => x.id === draftId);
            ok(d, COPY.text0188);
            if (d.submitted)
                return n;
            ok(d.status === 'draft', COPY.text0189);
            if (d.kind === 'quote') {
                d.submitted = true;
                return n;
            }
            B.draft(s, d.product, 'order', d.offerId);
            const item = B.product(s, d.product);
            const id = 'order-' + d.id;
            ok(!n.orders.some(o => o.id === id), COPY.text0190);
            n.orders.push({ id, draftId: d.id, channel: d.channel, at: new Date(runtime.now()).toISOString(), lines: [{ product: d.product, qty: d.qty, received: 0, stock: item.route.stock }] });
            d.submitted = true;
            d.status = 'ordered';
            return n;
        }
        function orderProgress(s, id) { const order = s.orders.find(o => o.id === id); ok(order, COPY.text0046); return { order, receipts: s.connection.receipts.filter(r => r.orderId === id && !r.reversed), invoices: s.connection.invoices.filter(r => r.orderId === id), remaining: B.round(order.lines.reduce((sum, l) => sum + l.qty - l.received, 0)) }; }
        function receiveOrder(s, id, documentId, qty, confirmed) {
            ok(confirmed === true, COPY.text0191);
            const order = s.orders.find(o => o.id === id);
            ok(order && order.lines.length === 1, COPY.text0192);
            ok(typeof documentId === 'string' && documentId.trim(), COPY.text0193);
            const line = order.lines[0], prior = s.connection.receipts.find(r => r.documentId === documentId);
            if (prior) {
                ok(prior.orderId === id && prior.qty === qty && !prior.reversed, COPY.text0194);
                return B.copy(s);
            }
            ok(Number.isFinite(qty) && qty > 0 && qty <= B.round(line.qty - line.received), COPY.text0195);
            ok(!s.documents.some(d => d.id === documentId), COPY.text0196);
            let n = B.copy(s);
            const lines = [{ product: line.product, stock: line.stock || B.product(s, line.product).route.stock, qty }];
            n.documents.push({ id: documentId, kind: 'delivery', orderId: id, booked: false, lines: lines.map(l => ({ ...l, resolved: true })) });
            n = B.receipt(n, lines, 'delivery:' + documentId, documentId);
            n.orders.find(o => o.id === id).lines[0].received = B.round(line.received + qty);
            n.connection.receipts.push({ orderId: id, documentId, qty, product: line.product, eventId: n.events.at(-1).id, reversed: false });
            return n;
        }
        function invoiceOrder(s, id, documentId, qty, netTotal) {
            const order = s.orders.find(o => o.id === id);
            ok(order && order.lines.length === 1, COPY.text0197);
            ok(typeof documentId === 'string' && documentId.trim(), COPY.text0198);
            const prior = s.connection.invoices.find(r => r.documentId === documentId);
            if (prior) {
                ok(prior.orderId === id && prior.qty === qty && prior.netTotal === netTotal, COPY.text0199);
                return B.copy(s);
            }
            ok(!s.documents.some(d => d.id === documentId), COPY.text0196);
            const line = order.lines[0], item = B.product(s, line.product), already = s.connection.invoices.filter(r => r.orderId === id).reduce((sum, r) => sum + r.qty, 0);
            ok(qty > 0 && qty + already <= line.qty, COPY.text0200);
            let n = B.purchase(s, { id: 'invoice:' + documentId, source: documentId, product: item.id, qty, unit: item.unit, netTotal, currency: 'EUR', confirmed: true, at: new Date(runtime.now()).toISOString() });
            n.documents.push({ id: documentId, kind: 'invoice', orderId: id, booked: false });
            n.connection.invoices.push({ orderId: id, documentId, qty, netTotal, product: item.id });
            return n;
        }
        return { ...B, setWorkContext, quick, undoQuick, undo, workPayload, linkResult, addLocation, placePath, countable, createMaterial, startCount, countEntryStamp, reopenCount, extendInventory, submitPurchase, orderProgress, receiveOrder, invoiceOrder };
    })();
    return { ...ConnectedModel, removalReason, historyProduct, removeEntry: (s, kind, id) => removeEntry(s, kind, id, runtime, ConnectedModel.placePath), addFloor(s, name) {
            const label = String(name).trim();
            if (!label)
                throw Error(COPY.text0201);
            if (s.floors.some(f => f.name.trim().toLocaleLowerCase('de') === label.toLocaleLowerCase('de')))
                throw Error(COPY.text0202);
            const next = ConnectedModel.copy(s);
            next.floors.push({ id: runtime.newId(), name: label });
            return next;
        }, documentQuantity(s, did, lid, qty) {
            const n = ConnectedModel.copy(s), d = n.documents.find(x => x.id === did), l = d?.lines.find(x => x.id === lid);
            if (!l || d.booked)
                throw Error(COPY.text0203);
            ConnectedModel.parseAmount(String(qty), ConnectedModel.product(n, l.product).unit);
            l.qty = qty;
            l.packs = null;
            l.content = null;
            return n;
        } };
}
