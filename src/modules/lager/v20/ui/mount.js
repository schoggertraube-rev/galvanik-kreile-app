import { LAGER_OBERFLAECHE_COPY as COPY } from "../../../../ui/lagerOberflaecheCopy.ts";
import { LAGER_BUCHUNG_COPY as BUCHUNG } from "../../../../ui/lagerBuchungCopy.ts";
import { LAGER_INVENTUR_COPY as INVENTUR } from "../../../../ui/lagerInventurCopy.ts";
import { drawMobileMenu, drawDialogDock, watchMobileMenu } from './mobile-menu.js';
import { template } from './template.js';
import { bindBackdropDismiss } from './dialog-dismiss.js';
import { installGlass } from './glass.js';
import { drawIcons } from './icons.js';
import QRCode from 'qrcode/lib/core/qrcode.js';
import { createPlanner } from '../logic/planner.js';
const tickets = new WeakMap();
// B8 verbindet QR, Belege, Druck und Einkauf mit den vorhandenen App-Wegen.
const spaetereAktionen = new Set([
    'scan-qr', 'v14-qr-create', 'v15-scan-archive', 'v15-start-scan', 'location-label',
    'capture-label', 'print-labels', 'host-inbox', 'host-orders', 'open-import',
    'procure', 'submit-order', 'purchase-detail',
]);
export async function mountLager(node, port, runtime, entry) {
    const ticket = Symbol();
    tickets.set(node, ticket);
    let session = await port.load(entry), destroyed = false, deviceAbort = null, chain = Promise.resolve();
    const noop = { open: async () => { }, refresh: async () => { }, idle: async () => { }, destroy() { } };
    if (tickets.get(node) !== ticket)
        return noop;
    node.innerHTML = template;
    const root = node.querySelector('#lager-modul');
    const planner = createPlanner(port, runtime, session), listeners = [], eventGroups = new Map();
    function listen(target, type, callback, options) {
        let group = eventGroups.get(target);
        if (!group) {
            group = new Map();
            eventGroups.set(target, group);
        }
        let list = group.get(type);
        if (!list) {
            list = [];
            group.set(type, list);
            const receive = event => {
                if (event.type === 'wheel' && event.target.closest?.('.c12-wheel'))
                    event.preventDefault();
                const targetNode = event.target;
                const task = async () => {
                    if (destroyed || !targetNode.isConnected)
                        return;
                    let stopped = false;
                    const e = new Proxy(event, { get(obj, key) {
                            if (key === COPY.text0749)
                                return () => { stopped = true; };
                            const value = Reflect.get(obj, key, obj);
                            return typeof value === 'function' ? value.bind(obj) : value;
                        } });
                    for (const h of [...list].sort((a, b) => Number(b.capture) - Number(a.capture))) {
                        if (stopped || destroyed)
                            break;
                        try {
                            await h.callback(e);
                        }
                        catch (err) {
                            fail(err);
                        }
                    }
                    hostDecorate();
                };
                chain = chain.then(task, task);
            };
            target.addEventListener(type, receive, { passive: false });
            listeners.push(() => target.removeEventListener(type, receive));
        }
        list.push({ callback, capture: options === true || !!options?.capture });
    }
    function groupIsAbrasive(id) { return S.products.some(p => p.group === id && ['belt', 'disc'].includes(p.family)) || g(id)?.kind === 'abrasive'; }
    async function callExternal(request) {
        deviceAbort?.abort();
        deviceAbort = new AbortController();
        const out = await port.external(request, deviceAbort.signal);
        if (destroyed)
            throw Error(COPY.text0229);
        if (out.status !== 'done' && out.status !== 'test')
            throw Error(out.message || COPY.text0230);
        if (out.snapshot) {
            session = out.snapshot;
            planner.accept(session);
            const ctx = S.connection.activeWork, draft = S.connection.receivingDraft;
            S = session.view;
            S.connection.activeWork = ctx;
            S.connection.receivingDraft = draft;
            savedRaw = session.revision;
        }
        return out;
    }
    function hostDecorate() {
        if (destroyed || !root)
            return;
        const perms = session.capabilities, requirements = { quick: 'book', 'commit-amount': qbox?.mode === 'count' ? 'count' : 'book', 'start-count': 'count', 'count-one': 'count', 'count-stock': 'count', 'count-row': 'count', 'confirm-count': COPY.text0750, 'save-settings': 'configure', 'business-save': 'configure', 'save-new': 'configure', 'save-group': 'configure', 'location-save': 'configure', 'submit-order': 'order' };
        for (const [act, cap] of Object.entries(requirements))
            if (!perms[cap])
                root.querySelectorAll('[data-act="' + act + '"]').forEach(el => { el.disabled = true; el.title = act === 'confirm-count' ? COPY.text0231 : COPY.text0232; });
        updateCountNavigation();
    }
    async function openEntry(next) {
        if (next.kind === 'work') {
            S.connection.activeWork = { ...next.context };
            orderContext = next.context.orderId;
            mode = 'take';
        }
        else if (next.kind === 'document') {
            mode = 'inbox';
            importId = next.documentId;
        }
        else
            mode = next.kind === 'inventory' && session.capabilities.count ? 'count' : 'take';
        close();
        render();
        hostDecorate();
    }
    async function reload(notification = false) {
        const ctx = S.connection.activeWork, draft = S.connection.receivingDraft, frame = captureNavigation(), oldCaps = session.capabilities;
        const incoming = await port.load();
        if (destroyed)
            return;
        // The port also signals a successful local write. Its receipt is already on screen.
        // Leave it mounted until the animation ends, unless the host has a newer view or access state.
        if (notification && root.querySelector('.v7-motion, .v15-remove-notice') && incoming.revision === session.revision
            && incoming.mode === session.mode && incoming.timeZone === session.timeZone
            && JSON.stringify(incoming.actor) === JSON.stringify(session.actor)
            && JSON.stringify(incoming.capabilities) === JSON.stringify(oldCaps)
            && JSON.stringify(incoming.pendingCommands) === JSON.stringify(session.pendingCommands))
            return;
        const accessChanged = actorId !== incoming.actor.id || incoming.mode !== session.mode ||
            JSON.stringify(oldCaps) !== JSON.stringify(incoming.capabilities);
        if (accessChanged || incoming.revision !== savedRaw)
            dismissedForms.clear();
        if (accessChanged) {
            countDrafts.clear();
            settingsDrafts.clear();
            navDrafts.clear();
            parkedInventory = null;
        }
        session = incoming;
        planner.accept(session);
        S = session.view;
        S.connection.activeWork = ctx;
        S.connection.receivingDraft = draft;
        savedRaw = session.revision;
        actorId = session.actor.id;
        render();
        if (frame) {
            if (accessChanged) {
                close();
                $('.t-modalbody')?.replaceChildren();
                $('.t-modalfoot')?.replaceChildren();
            }
            else
                await restoreNavigation(frame);
        }
        hostDecorate();
    }
    const handle = { open: async (next) => { await handle.idle(); await openEntry(next); }, refresh: async () => { await handle.idle(); await reload(); }, idle: async () => {
            let pending;
            do {
                pending = chain;
                await pending;
            } while (pending !== chain);
        }, destroy() {
            destroyed = true;
            deviceAbort?.abort();
            for (const remove of listeners)
                remove();
            stopCamera();
            for (const card of root.querySelectorAll('[data-product]')) {
                const job = motionJobs.get(card);
                if (job) {
                    clearTimeout(job.timeout);
                    if (job.raf)
                        cancelAnimationFrame(job.raf);
                }
            }
            if (tickets.get(node) === ticket) {
                tickets.delete(node);
                node.replaceChildren();
            }
        } };
    const M = planner.model, $ = s => root.querySelector(s), $$ = s => [...root.querySelectorAll(s)];
    const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmt = n => n === null ? '?' : new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 }).format(n);
    const ico = n => '<i data-lucide="' + esc(n) + '" aria-hidden="true"></i>';
    function btn(label, act, attrs = '', kind = '') {
        if (spaetereAktionen.has(act) || act === 'mode' && attrs.includes('data-mode="inbox"'))
            return '';
        return '<button type="button" class="t-button ' + kind + '" data-act="' + esc(act) + '" ' + attrs + '>' + label + '</button>';
    }
    const pidattrs = p => 'data-id="' + esc(p.id) + '"';
    let S = session.view, mode = 'take', group = S.groups[0]?.id || '', family = S.products.some(p => p.group === S.groups[0]?.id && p.family === 'belt') ? 'belt' : 'all', qbox = null, documentId = null, newForm = null, photo = null, error = '', notice = null;
    const successes = new Map(), settingsDrafts = new Map();
    let actorId = session.actor.id, dialogReturn = null, activeReport = null, reportFilter = 'all', historyFilter = 'all', detailReport = null, detailStock = null, reportPanel = 'dashboard';
    let savedRaw = session.revision;
    const p = id => { const item = M.product(S, id); return item && scanContext?.product === id ? { ...item, route: { ...item.route, stock: scanContext.stock } } : item; }, r = id => S.stocks.find(x => x.id === id), place = id => S.places.find(x => x.id === id), g = id => S.groups.find(x => x.id === id);
    const icons = () => drawIcons(root);
    function art(item) { return '<div class="ml-art tone-' + (g(item.group)?.tone || 'steel') + '" aria-hidden="true">' + (item.photo ? '<img class="ml-labelphoto" src="' + esc(item.photo) + '" alt="">' : '<span class="ml-object ' + item.shape + '"><em></em></span>') + '</div>'; }
    function unit(item) { return item.unit === COPY.text0633 ? COPY.text0751 : item.unit; }
    function routeLabel(item) { const row = r(item.route?.stock); return (row ? place(row.place)?.name : COPY.text0233) + ' → ' + (place(item.route?.to)?.name || COPY.text0234); }
    function variantCard(item) { return '<article class="t-variant" data-product="' + esc(item.id) + '"><div class="t-variant-top"><div><h3>' + esc(item.variant) + '</h3><p>' + esc(item.size) + '</p><span class="t-variantroute">' + esc(routeLabel(item)) + '</span></div></div>' + meter(item) + actions(item) + '</article>'; }
    function familyPanel(name, shape, items) { const first = items[0]; return '<section class="t-family"><header class="t-familyhead">' + art(first) + '<div><span class="t-eyebrow">' + esc(g(first.group).name) + '</span><h2>' + name + '</h2><span>' + items.length + COPY.text0759 + btn(ico('plus') + COPY.text0760, 'new', 'data-family="' + esc(shape) + '"', 't-soft') + '</header><div class="t-routebar">' + ico('move-right') + '<span>' + esc(items.every(item => routeLabel(item) === routeLabel(first)) ? routeLabel(first) : COPY.text0235) + '</span>' + btn(COPY.text0761, 'route', pidattrs(first) + ' data-family="' + esc(shape) + '"') + '</div><div class="t-variants">' + items.map(variantCard).join('') + '</div></section>'; }
    function singleCard(item) { return '<article class="t-single" data-product="' + esc(item.id) + '"><header>' + art(item) + '<div><h2>' + esc(item.name) + '</h2><p>' + esc(item.variant) + '</p><span class="t-packnote">' + esc(item.packageKind) + COPY.text0762 + fmt(item.pack) + ' ' + esc(unit(item)) + '</span></div></header>' + meter(item) + '<div class="t-routebar"><span>' + esc(routeLabel(item)) + '</span>' + btn(COPY.text0761, 'route', pidattrs(item)) + '</div>' + actions(item) + '</article>'; }
    function catalogue() { const items = S.products.filter(x => group === 'all' || x.group === group); const belts = items.filter(p => p.family === 'belt'), discs = items.filter(p => p.family === 'disc'), others = items.filter(p => !['belt', 'disc'].includes(p.family)); return '<div class="t-categories">' + S.groups.map(x => btn(esc(x.name), 'group', 'data-id="' + esc(x.id) + '" aria-pressed="' + (group === x.id) + '"', group === x.id ? 'selected' : '')).join('') + btn(ico('plus'), 'new-group', COPY.text0236) + '</div>' + (groupIsAbrasive(group) ? '<div class="t-filterrow">' + [['all', COPY.text0763], ['belt', COPY.text0764], ['disc', COPY.text0765]].map(([id, label]) => btn(label, 'family', 'data-id="' + esc(id) + '" aria-pressed="' + (family === id) + '"', family === id ? 'selected' : '')).join('') + '</div>' : '') + (belts.length && ['all', 'belt'].includes(family) ? familyPanel(COPY.text0766, 'belt', belts) : '') + (discs.length && ['all', 'disc'].includes(family) ? familyPanel(COPY.text0767, 'disc', discs) : '') + (others.length && family === 'all' ? '<div class="t-singles">' + others.map(singleCard).join('') + '</div>' : '') + (!groupIsAbrasive(group) ? btn(ico('plus') + (group === 'chem' ? COPY.text0237 : COPY.text0238), 'new', 'data-family="' + (S.products.find(x => x.group === group)?.family || 'box') + '"', 't-addmaterial') : ''); }
    function countCard(row, archived = false, atKnownPlace = false) { const item = p(row.product), done = row.count !== null, conflict = !archived && M.countConflicts(S).includes(row.stock); return '<button class="t-countcard ' + (done && !conflict ? 'counted' : '') + (conflict ? ' conflict' : '') + '" data-act="' + (archived ? 'correct-count' : 'count-row') + '" data-stock="' + esc(row.stock) + '" data-index="' + (S.inventory?.rows.indexOf(row) ?? -1) + '">' + art(item) + '<span class="t-countidentity"><strong>' + esc(item.name + ' · ' + item.variant) + '</strong><small>' + esc([item.size, atKnownPlace ? '' : placeName(place(row.place))].filter(Boolean).join(' · ')) + '</small></span><span class="t-countnumber">' + (done ? fmt(row.count) : '—') + '<small>' + esc(unit(item)) + '</small></span><span class="t-countstatus">' + ico(conflict ? 'triangle-alert' : done ? 'check' : 'scan') + (conflict ? COPY.text0771 : done ? COPY.text0772 : COPY.text0246) + '</span></button>'; }
    function qValue() {
        const item = p(qbox.pid);
        if (qbox.pack) {
            if (qbox.full === '' && qbox.rest === '')
                throw Error(COPY.text0254);
            const full = qbox.full === '' ? 0 : M.parseAmount(qbox.full, COPY.text0633);
            const rest = qbox.rest === '' ? 0 : M.parseAmount(qbox.rest, item.unit);
            return M.round(full * item.pack + rest);
        }
        if (qbox.mode === 'count' && ['ml', 'g'].includes(qbox.unit) && ['l', 'kg'].includes(item.unit)) {
            const raw = qbox.text.trim();
            if (!/^\d+$/.test(raw))
                throw Error(COPY.text1107 + qbox.unit + COPY.text0255);
            return M.parseAmount(String(Number(raw) / 1000), item.unit);
        }
        return M.parseAmount(qbox.text, qbox.unit);
    }
    // A draft belongs to this count and this stock row. Only the Save action updates the inventory.
    const countDrafts = new Map();
    function draftKey(row) { return S.inventory.id + '/' + row.stock; }
    function rememberCountDraft() {
        const row = qbox?.mode === 'count' ? S.inventory?.rows[qbox.idx] : null;
        if (!row)
            return;
        countDrafts.set(draftKey(row), {
            count: row.count, revision: qbox.basisRev, text: qbox.text, unit: qbox.unit, lastStep: qbox.lastStep
        });
    }
    function initialiseTapCount(row, item) {
        countInputMode = 'keys';
        const metricUnit = item.unit === 'l' ? 'ml' : item.unit === 'kg' ? 'g' : null;
        if (metricUnit && !handyZaehlblatt() && (row.count === null || row.count < 1)) {
            qbox.unit = metricUnit;
            if (row.count !== null)
                qbox.text = String(M.round(row.count * 1000)).replace('.', ',');
        }
        const draft = countDrafts.get(draftKey(row));
        if (draft && draft.revision === qbox.basisRev && draft.count === row.count) {
            qbox.text = draft.text;
            qbox.unit = draft.unit;
            qbox.lastStep = draft.lastStep;
        }
        if (handyZaehlblatt() && qbox.unit === 'ml') {
            qbox.text = qbox.text === '' ? '' : String(qValue()).replace('.', ',');
            qbox.unit = 'l';
        }
    }
    function applyCountingStep(step, subtract) {
        if (!Number.isFinite(step) || step <= 0)
            return;
        const item = p(qbox.pid);
        const metric = ['kg', 'l'].includes(item.unit);
        const current = qbox.text.trim() === '' ? 0 : qValue();
        const next = M.round(Math.max(0, current + (subtract ? -step : step) / (metric ? 1000 : 1)));
        M.parseAmount(String(next), item.unit);
        qbox.lastStep = step;
        countValue(['ml', 'g'].includes(qbox.unit) ? M.round(next * 1000) : next, false);
        const value = $('.c14-count-entry');
        if (value && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
            value.animate([{ transform: 'scale(1.015)' }, { transform: 'scale(1)' }], { duration: 140 });
        }
    }
    function amountOriginal(pid, m, idx = -1) {
        const item = p(pid), row = idx >= 0 ? S.inventory.rows[idx] : null;
        const count = row?.count, quick = M.quickAmounts(item), start = quick.length ? String(quick[0]).replace('.', ',') : '';
        qbox = { pid, mode: m, idx, text: m === 'take' ? start : m === 'count' && count !== null && count !== undefined ? String(count).replace('.', ',') : '', unit: item.unit === 'l' && m === 'take' ? 'ml' : item.unit, pack: false, full: '', rest: '', target: 'total', key: M.id('command'), replaceOnKey: true, basisRev: row ? r(row.stock).rev : null };
        if (m === 'count' && row)
            initialiseTapCount(row, item);
        drawAmount();
    }
    function preiswahlNoetig() {
        return qbox?.mode === 'take' && Boolean(orderContext) && typeof S.connection.activeWork?.imPreisEnthalten !== 'boolean';
    }
    function preiswahlFehlt() {
        return preiswahlNoetig() && typeof qbox.imPreisEnthalten !== 'boolean';
    }
    function preiswahl() {
        if (!preiswahlNoetig()) return '';
        return '<fieldset><legend>' + BUCHUNG.preisfrage + '</legend>' +
            btn(BUCHUNG.preisEnthaltenJa, 'price-choice', 'data-choice="ja" aria-pressed="' + (qbox.imPreisEnthalten === true) + '"') +
            btn(BUCHUNG.preisEnthaltenNein, 'price-choice', 'data-choice="nein" aria-pressed="' + (qbox.imPreisEnthalten === false) + '"') + '</fieldset>';
    }
    function drawKeyboard() {
        const item = p(qbox.pid), count = qbox.mode === 'count', receive = qbox.mode === 'receive', doc = qbox.mode === 'doc', label = count ? (S.inventory?.importId ? COPY.text0779 : S.inventory?.rows[qbox.idx]?.count !== null ? COPY.text0256 : COPY.text0257) : receive ? COPY.text0780 : doc ? COPY.text0258 : COPY.text0259;
        let n = null;
        try {
            n = qValue();
        }
        catch { }
        const activeUnit = qbox.pack ? (qbox.target === 'full' ? COPY.text0633 : item.unit) : qbox.unit;
        const field = qbox.pack ? '<div class="t-packfields">' + btn(COPY.text0781 + fmt(item.pack) + ' ' + esc(unit(item)) + '</small><strong>' + esc(qbox.full || '—') + '</strong>', 'number-target', 'data-target="full"', qbox.target === 'full' ? 'active' : '') + btn(COPY.text0782 + esc(unit(item)) + '</small><strong>' + esc(qbox.rest || '—') + '</strong>', 'number-target', 'data-target="rest"', qbox.target === 'rest' ? 'active' : '') + COPY.text0783 + (n === null ? '—' : fmt(n)) + ' ' + esc(unit(item)) + '</strong></div>' : '<label class="t-amountbox"><span>' + label + '</span><div><input id="t-amount" type="text" inputmode="none" autocomplete="off" aria-label="' + esc(label) + ' in ' + esc(qbox.unit) + '" value="' + esc(qbox.text) + '" placeholder="—"><strong>' + esc(qbox.unit === COPY.text0633 ? COPY.text0751 : qbox.unit) + '</strong></div></label>';
        const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', (['l', 'kg'].includes(activeUnit) ? ',' : 'clear'), '0', 'back'];
        const text = count ? (S.inventory?.importId ? (n === null ? COPY.text0260 : fmt(n) + ' ' + unit(item) + COPY.text0261) : (n === null ? COPY.text0784 : fmt(n) + ' ' + unit(item) + COPY.text0785)) : receive ? (n === null ? COPY.text0262 : fmt(n) + ' ' + unit(item) + ' einbuchen') : doc ? COPY.text0263 : n === null ? COPY.text0786 : (qbox.unit === 'ml' && !qbox.pack ? fmt(n * 1000) + ' ml' : fmt(n) + ' ' + unit(item)) + ' entnehmen';
        const source = r(item.route?.stock), rest = source?.qty === null ? null : M.round((source?.qty || 0) - (n || 0));
        modal(label, (item.mixedPacks ? COPY.text0787 + item.packageSizes.map(fmt).join(' / ') + ' ' + esc(unit(item)) + COPY.text0264 + esc(unit(item)) + COPY.text0788 : '') + '<div class="t-amountitem">' + art(item) + '<div><strong>' + esc(item.name + ' · ' + item.variant) + '</strong><span>' + esc(item.size || item.packageKind + ' · ' + fmt(item.pack) + ' ' + unit(item)) + '</span></div></div>' +
            '<div class="t-amountcontext">' + (count ? S.inventory?.importId ? COPY.text0265 : esc(place(S.inventory.rows[qbox.idx].place)?.name) + COPY.text0266 : receive || doc ? COPY.text0789 + esc(place(source?.place)?.name) : esc(routeLabel(item))) + '</div>' + field +
            '<div class="t-numberpad">' + keys.map(k => btn(k === 'back' ? ico('delete') : k === 'clear' ? 'C' : k, 'number', 'data-key="' + esc(k) + '"' + (k === 'back' ? COPY.text0267 : ''))).join('') + '</div>' +
            '<div class="t-numberoptions">' + (item.unit === 'l' && !qbox.pack ? btn(qbox.unit === 'ml' ? COPY.text0268 : COPY.text0269, 'unit-switch') : '') + ((count || receive || doc) && !item.mixedPacks ? btn(qbox.pack ? COPY.text0790 : COPY.text0791, 'pack-switch') : '') + btn(count ? COPY.text0792 : COPY.text0793, 'number', 'data-key="clear"') + '</div>' +
            (!count && !receive && !doc ? COPY.text0270 + (rest === null ? '?' : fmt(rest)) + ' ' + esc(unit(item)) + '</strong></div>' : '') + preiswahl(), btn(ico('check') + esc(text), 'commit-amount', (n === null || (n === 0 && !count) || preiswahlFehlt() ? 'disabled' : ''), 't-primary t-full'));
    }
    function routeModal(pid, fam = null) { const item = p(pid), sources = M.reserves(S, pid); modal(COPY.text0794, '<div class="t-amountitem">' + art(item) + '<strong>' + esc(item.name + ' · ' + item.variant) + COPY.text0271 + sources.map(x => '<option value="' + esc(x.id) + '" ' + (x.id === item.route.stock ? 'selected' : '') + '>' + esc(displayPlacePath(x.place)) + ' · ' + fmt(x.qty) + ' ' + esc(unit(item)) + '</option>').join('') + COPY.text0272 + S.places.filter(x => x.id !== r(item.route.stock)?.place).map(x => '<option value="' + esc(x.id) + '" ' + (x.id === item.route.to ? 'selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></label>' + (fam ? COPY.text0273 : ''), btn(COPY.text0274, 'save-route', 'data-id="' + esc(pid) + '"' + (fam ? ' data-family="' + esc(fam) + '"' : ''), 't-primary t-full')); }
    function newMaterial(fam) {
        if (!g(group)) {
            newGroup();
            return;
        }
        if (!S.places.length) {
            newLocation();
            return;
        }
        const template = S.products.find(p => p.family === fam);
        newForm = { family: fam, group: group, step: 1, name: ['belt', 'disc'].includes(fam) ? template?.name || '' : '', variant: '', size: template?.size || '', pack: template?.pack || 1, unit: template?.unit || (fam === 'can' ? 'l' : COPY.text0633), place: template ? S.stocks.find(r => r.id === template.route?.stock)?.place || S.places[0]?.id || '' : S.places[0]?.id || '' };
        photo = null;
        drawNew();
    }
    function fail(e) {
        if (destroyed)
            return;
        const target = $('.t-dialog[open] .t-modalerror');
        if (target)
            target.textContent = e.message;
        else {
            error = e.message;
            render();
        }
    }
    // V5 additions live inside the existing interaction closure.
    let importId = null, returnToInbox = false;
    const displayLabel = value => session.mode === 'test' ? value.replace(/^TEST\s+/i, '') : value;
    const shortGroup = x => displayLabel(x?.shortName || x?.name || COPY.text0670);
    function cardTools(item) {
        const label = esc([displayLabel(item.name), item.variant, item.size].filter(Boolean).join(' · '));
        return '<span class="material-card-tools">' +
            btn(ico('map-pin'), 'article-locations', pidattrs(item) + COPY.text0275 + label + '"', 'v5-icon material-locate') +
            btn(ico('ellipsis'), 'settings', pidattrs(item) + COPY.text0795 + label + '"', 'v5-icon') + '</span>';
    }
    function variantCard(item) { return '<article class="t-variant" data-product="' + esc(item.id) + '"><div class="t-variant-top"><div><h3>' + esc(item.variant) + '</h3><p>' + esc(item.size) + '</p></div>' + cardTools(item) + '</div>' + meter(item) + actions(item) + '</article>'; }
    function familyPanel(name, shape, items) { return '<section class="t-family"><header class="v5-familyhead">' + art(items[0] || { group, shape }) + '<div class="v5-familytabs">' + [['belt', COPY.text0764], ['disc', COPY.text0765], ['tub', COPY.text0796]].map(([key, label]) => btn(label, 'family', 'data-id="' + esc(key) + '" aria-pressed="' + (family === key) + '"', family === key ? 'selected' : '')).join('') + '</div>' + btn(ico('plus'), 'new', 'data-family="' + esc(shape) + COPY.text0276, 'v5-icon') + '</header><div class="t-variants">' + items.map(variantCard).join('') + '</div></section>'; }
    function singleCard(item) {
        const pack = item.mixedPacks ? COPY.text0797 + item.packageSizes.map(fmt).join(' / ') :
            item.pack == null ? '' : esc(item.packageKind) + COPY.text0762 + fmt(item.pack);
        const packNote = pack && unit(item) ? '<span class="t-packnote">' + pack + ' ' + esc(unit(item)) + '</span>' : '';
        return '<article class="t-single" data-product="' + esc(item.id) + '"><header>' + art(item) + '<div><h2>' + esc(item.name) + '</h2><p>' + esc(item.variant) + '</p>' + packNote + '</div>' + cardTools(item) + '</header>' + meter(item) + actions(item) + '</article>';
    }
    function catalogue() { const items = S.products.filter(x => x.group === group), chosen = items.filter(x => family === 'all' || x.family === family), shown = S.groups.slice(0, 5); return COPY.text0277 + shown.map(x => btn('<span>' + esc(shortGroup(x)) + '</span>', 'group', 'data-id="' + esc(x.id) + '" aria-label="' + esc(x.name) + '" aria-pressed="' + (group === x.id) + '"', group === x.id ? 'selected' : '')).join('') + btn(ico('grid-2x2') + '<span>' + (shown.some(x => x.id === group) ? COPY.text0742 : esc(shortGroup(g(group)))) + '</span>', 'all-groups', 'aria-label="' + esc(shown.some(x => x.id === group) ? COPY.text0798 : (g(group)?.name || COPY.text0278)) + '"', '' + (shown.some(x => x.id === group) ? '' : 'selected')) + '</nav>' + (groupIsAbrasive(group) && ['belt', 'disc'].includes(family) ? familyPanel(family === 'belt' ? COPY.text0766 : COPY.text0767, family, chosen) : groupIsAbrasive(group) ? '<section class="t-family"><header class="v5-familyhead">' + art(items.find(x => x.family === 'tub') || items[0] || { group, shape: 'tub' }) + '<div class="v5-familytabs">' + [['belt', COPY.text0764], ['disc', COPY.text0765], ['tub', COPY.text0796]].map(([id, label]) => btn(label, 'family', 'data-id="' + esc(id) + '" aria-pressed="' + (family === id) + '"', family === id ? 'selected' : '')).join('') + '</div></header><div class="t-singles">' + chosen.map(singleCard).join('') + '</div></section>' : '<div class="t-singles">' + items.map(singleCard).join('') + '</div>') + (!items.length ? '<div class="v5-empty">' + ico('package') + COPY.text0279 + btn(COPY.text0280, 'new', 'data-family="box"', 't-primary') + '</div>' : ''); }
    function allGroups() {
        modal(COPY.text0799, '<div class="v5-groupgrid">' + S.groups.map(x => btn(esc(displayLabel(x.name)), 'choose-group', 'data-id="' + esc(x.id) + '"')).join('') + '</div>' +
            removalOptions(COPY.text0281, S.groups.filter(x => x.canRemove !== false).map(x => ['group', x.id])), btn(ico('plus') + COPY.text0282, 'new-group', '', 't-full'));
    }
    function amount(pid, m, idx = -1) {
        amountOriginal(pid, m, idx);
        if (m === 'take') {
            const item = p(pid), source = r(item.route.stock);
            qbox.slider = true;
            qbox.sourceTo = item.route.to;
            qbox.sourceRev = source?.rev ?? null;
            qbox.sourceStock = source?.id ?? null;
            qbox.stops = M.steps(S, pid, source?.id);
            qbox.slideIndex = Math.max(0, qbox.stops.indexOf(item.unit === 'l' ? .25 : 1));
            if (qbox.stops.length) {
                qbox.text = String(item.unit === 'l' ? M.round(qbox.stops[qbox.slideIndex] * 1000) : qbox.stops[qbox.slideIndex]).replace('.', ',');
            }
            drawAmount();
        }
    }
    function drawAmount() {
        if (qbox?.mode === 'count') {
            drawCount();
            return;
        }
        if (!qbox.slider || preiswahlNoetig()) {
            drawKeyboard();
            return;
        }
        const item = p(qbox.pid), source = r(item.route.stock), stops = qbox.stops, u = item.unit === 'l' ? 'ml' : unit(item);
        if (!stops.length) {
            modal(COPY.text0283, '<div class="t-amountitem">' + art(item) + '<strong>' + esc(item.name + ' · ' + item.variant) + '</strong></div><div class="v5-empty"><strong>' + fmt(source?.qty ?? null) + ' ' + esc(unit(item)) + COPY.text0284, btn(source?.qty !== null && source?.quality === 'exact' && source?.qty > 0 ? COPY.text0285 : COPY.text0286, source?.qty !== null && source?.quality === 'exact' && source?.qty > 0 ? 'slider-exact' : 'count-one', pidattrs(item), 't-primary t-full'));
            return;
        }
        const n = stops[qbox.slideIndex], display = n => fmt(item.unit === 'l' ? M.round(n * 1000) : n), rest = M.round(source.qty - n);
        modal(COPY.text0800, '<div class="t-amountitem">' + art(item) + '<div><strong>' + esc(item.name + ' · ' + item.variant) + '</strong><span>' + esc(item.size || item.packageKind) + '</span></div></div><div class="t-amountcontext">' + esc(routeLabel(item)) + '</div><div class="v5-slideramount"><strong id="v5-slide-value">' + display(n) + '</strong><span>' + esc(u) + '</span></div><div class="v5-sliderzone"><input id="v5-slider" type="range" min="0" max="' + (stops.length - 1) + '" step="1" value="' + esc(qbox.slideIndex) + COPY.text0801 + display(n) + ' ' + esc(u) + '" ' + (stops.length === 1 ? 'disabled' : '') + '></div><div class="v5-stops">' + stops.map((x, i) => btn(display(x) + ' <small>' + esc(u) + '</small>', 'slider-stop', 'data-index="' + esc(i) + '" aria-pressed="' + (i === qbox.slideIndex) + '"')).join('') + COPY.text0287 + fmt(rest) + ' ' + esc(unit(item)) + '</strong></div><div class="v5-exact">' + btn(COPY.text0288, 'slider-exact') + '</div>', btn(ico('check') + ' ' + display(n) + ' ' + esc(u) + ' entnehmen', 'commit-amount', '', 't-primary t-full'));
    }
    function selectStop(index) {
        if (!qbox?.stops?.length)
            return;
        const i = Math.max(0, Math.min(qbox.stops.length - 1, Math.round(index))), item = p(qbox.pid), n = qbox.stops[i], display = fmt(item.unit === 'l' ? M.round(n * 1000) : n), u = item.unit === 'l' ? 'ml' : unit(item);
        qbox.slideIndex = i;
        qbox.text = String(item.unit === 'l' ? M.round(n * 1000) : n).replace('.', ',');
        $('#v5-slide-value').textContent = display;
        $('#v5-slider').value = i;
        $('#v5-slider').setAttribute('aria-valuetext', display + ' ' + u);
        $('#v5-slide-rest').textContent = fmt(M.round(r(item.route.stock).qty - n)) + ' ' + unit(item);
        $$('.v5-stops button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.index) === i)));
        $('.t-modalfoot button').textContent = display + ' ' + u + ' entnehmen';
    }
    function importView() { const doc = S.imports.find(d => d.id === importId); return '<div class="v5-inboxtop">' + btn(ico('arrow-left') + COPY.text0802, 'mode', 'data-mode="take"') + btn(COPY.text0768, 'host-inbox') + '</div><section class="v5-inbox"><header><span class="v5-fileicon">' + ico('scan-line') + COPY.text0803 + (doc ? importDocument(doc) : S.imports.length ? S.imports.map(d => btn(esc(d.number), 'open-import', 'data-import="' + esc(d.id) + '"')).join('') : '<div class="v5-inboxempty">' + ico('file-text') + COPY.text0289) + '</section>'; }
    function importDocument(d) { const l = d.line, item = l.product ? p(l.product) : null, existing = l.candidate ? p(l.candidate) : null, draw = item || { name: l.name, shape: l.shape, group: l.group || 'abrasive' }; return '<div class="v5-importdoc"><div class="t-between"><strong>' + esc(d.number) + '</strong><span class="t-pill ' + (d.booked || l.resolved ? 'green' : '') + '">' + (d.booked ? (d.reversed ? COPY.text0641 : COPY.text0769) : l.status === 'known' ? COPY.text0804 : l.resolved ? COPY.text0290 : COPY.text0291) + '</span></div><div class="v5-importitem">' + art(draw) + '<div><strong>' + esc(l.name) + '</strong><span>' + esc(l.variant + ' · ' + l.size) + COPY.text0805 + esc(l.sku) + '</small></div><strong>' + fmt(l.qty) + '<small>' + esc(l.unit) + '</small></strong></div>' + (l.status === 'changed' ? '<div class="v5-reviewnote">' + ico('triangle-alert') + COPY.text0292 + fmt(l.pack) + ' statt ' + fmt(S.mappings.find(m => m.product === l.candidate)?.pack || 10) + ' ' + esc(l.unit) + '</div>' : '') + (!l.resolved ? COPY.text0293 + S.products.filter(x => x.unit === l.unit).map(x => '<option value="' + esc(x.id) + '" ' + (x.id === l.candidate ? 'selected' : '') + '>' + esc(x.name + ' · ' + x.variant + ' · ' + x.size) + '</option>').join('') + '</select></label><div id="v5-newmaster" ' + (existing ? 'hidden' : '') + COPY.text0806 + (!l.group ? 'selected' : '') + COPY.text0294 + S.groups.map(x => '<option value="' + esc(x.id) + '" ' + (x.id === l.group ? 'selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></label><label class="t-field" id="v5-newgroup-field" ' + (l.group ? 'hidden' : '') + COPY.text0807 + esc(l.proposedGroup) + COPY.text0808 + esc(l.unit) + '</label></div>' + btn(existing ? COPY.text0295 : COPY.text0291, 'confirm-import', '', 't-primary t-full') : '<div class="v5-assignment">' + ico('folder-check') + '<span>' + esc(g(item.group)?.name) + '</span>' + ico('chevron-right') + '<strong>' + esc(item.name + ' · ' + item.variant) + '</strong></div>' + (d.booked ? '<div class="t-success">' + ico('check') + '<strong>' + (d.reversed ? COPY.text0296 : COPY.text0297) + '</strong></div>' : (r(item.route.stock)?.qty === null || r(item.route.stock)?.quality !== 'exact' ? btn(COPY.text0298, 'count-import', pidattrs(item), 't-primary t-full') : btn(COPY.text0299 + fmt(l.qty) + ' ' + unit(item) + ' einbuchen', 'receive-import', '', 't-primary t-full')))) + '</div>'; }
    let scanContext = null, qrIntent = 'take', printSelection = null, printKey = null, printJobId = null;
    const activeRuns = new Map(), motionJobs = new WeakMap();
    // Functions are rebound below after all renderers are defined.
    function close() {
        clearNavigation();
        stopCamera();
        for (const card of $$('[data-product]')) {
            const motion = motionJobs.get(card);
            if (motion) {
                clearTimeout(motion.timeout);
                if (motion.raf)
                    cancelAnimationFrame(motion.raf);
                motion.node?.remove();
                motionJobs.delete(card);
            }
        }
        const dialog = $('.t-dialog');
        if (dialog.open)
            dialog.close();
        qbox = null;
        newForm = null;
        photo = null;
    }
    async function put(next) {
        const local = { activeWork: next.connection.activeWork, receivingDraft: next.connection.receivingDraft || null, importId: next.inventory?.importId || null };
        let result, eventId;
        try {
            ({ snapshot: result, eventId } = await planner.commit(next));
        }
        catch (err) {
            if (destroyed)
                return;
            if (err.snapshot) {
                session = err.snapshot;
                S = session.view;
                S.connection.activeWork = local.activeWork;
                S.connection.receivingDraft = local.receivingDraft;
                savedRaw = session.revision;
                render();
            }
            updateStorage();
            throw err;
        }
        if (destroyed)
            return;
        session = result;
        S = result.view;
        S.connection.activeWork = local.activeWork;
        S.connection.receivingDraft = local.receivingDraft;
        if (S.inventory && local.importId)
            S.inventory.importId = local.importId;
        savedRaw = session.revision;
        actorId = session.actor.id;
        syncWorkBanner();
        updateStorage();
        return eventId;
    }
    function updateStorage() {
        for (const footer of $$('.t-footer>span'))
            footer.innerHTML = storageMarkup();
    }
    function storageMarkup() { return (planner.pending ? btn(COPY.text0300, 'retry-storage', '', 'v7-storage-retry') : ''); }
    async function retryStorage() {
        const ctx = S.connection.activeWork;
        session = await planner.retry();
        if (destroyed)
            return;
        S = session.view;
        S.connection.activeWork = ctx;
        savedRaw = session.revision;
        error = '';
        close();
        render();
    }
    function meter(item) {
        const source = r(item.route?.stock), total = M.reserveTotal(S, item.id), unknown = !source || source.qty === null || source.quality !== 'exact';
        const count = S.stocks.filter(row => row.product === item.id && row.state === 'reserve').length;
        const needs = total.unknown || total.estimated || (item.min !== null && total.known <= item.min), warning = unknown || source.qty === 0 || needs;
        const label = unknown ? COPY.text0301 : source.qty === 0 ? COPY.text0302 : needs ? COPY.text0753 : COPY.text0754;
        return '<div class="t-stock ' + (warning ? 'warning' : '') + '"><div><strong><span class="v7-stockvalue">' + esc(unknown ? '?' : fmt(source.qty)) + '</span> <small>' + esc(unit(item)) + '</small></strong><span>' + ico(warning ? 'triangle-alert' : 'package') + label + '</span></div>' + (count > 1 ? '<small class="v7-source">' + esc(place(source?.place)?.name || COPY.text0233) + ' · gesamt ' + fmt(total.known) + (total.unknown ? ' + ?' : '') + ' ' + esc(unit(item)) + '</small>' : '') + '</div>';
    }
    function tapReceipt(item) {
        const run = runFor(item), has = run && run.total > 0;
        return '<div class="v7-receiptbody ' + (has ? 'v6-sum' : 'v6-ready') + '">' + (has ? '<span>' + ico('check') + COPY.text0809 + quantity(item, run.total) + '</strong>' + btn(ico('undo-2') + COPY.text0757, 'undo-quick', 'data-run="' + esc(run.id) + COPY.text0303, 'v6-undo') : '') + '</div>';
    }
    function actionsV11(item) {
        if (mode === 'receive') {
            const source = r(item.route?.stock), unknown = !source || source.qty === null || source.quality !== 'exact';
            return unknown ? btn(COPY.text0304, 'count-one', pidattrs(item), 't-primary') : btn(ico('package-plus') + COPY.text0305, 'amount', pidattrs(item) + ' data-mode="receive"', 't-primary');
        }
        const source = r(item.route?.stock), target = place(item.route?.to), values = M.quickAmounts(item), n = values[0];
        if (!values.length)
            return btn(COPY.text0800, 'amount', pidattrs(item) + ' data-mode="take"', 't-primary');
        const disabled = n => !source || source.qty === null || source.quality !== 'exact' || source.qty < n || !target;
        const attrs = n => pidattrs(item) + ' data-qty="' + esc(n) + '" data-source="' + esc(item.route?.stock) + '" data-target="' + esc(item.route?.to) + '" aria-label="' + esc(quantity(item, n) + ' entnehmen · ' + displayLabel(target?.name || COPY.text0306)) + '"' + (disabled(n) ? ' disabled' : '');
        return '<div class="v6-actions">' + btn('<strong>' + quantity(item, n) + '</strong><span>entnehmen · ' + esc(displayLabel(target?.name.replace(COPY.text0810, '') || COPY.text0234)) + '</span>', 'quick', attrs(n), 't-primary v6-mainquantity') + '<div class="t-subactions">' + values.slice(1).map(n => btn('<b>' + quantity(item, n) + '</b><span>entnehmen</span>', 'quick', attrs(n), 'v7-quick')).join('') + btn(COPY.text0800, 'amount', pidattrs(item) + ' data-mode="take"') + '</div><div class="v6-receipt" data-receipt="' + esc(item.id) + '" role="status" aria-live="polite" aria-atomic="true">' + tapReceipt(item) + '</div>' + (disabled(n) ? btn(!source || !target ? COPY.text0307 : source.qty === null || source.quality !== 'exact' ? COPY.text0286 : COPY.text0283, !source || !target ? 'route' : 'count-one', pidattrs(item), 't-warning-link') : '') + '</div>';
    }
    function refreshTap(item) {
        for (const card of $$('[data-product="' + item.id + '"]')) {
            const motion = motionJobs.get(card);
            if (motion) {
                clearTimeout(motion.timeout);
                if (motion.raf)
                    cancelAnimationFrame(motion.raf);
                motion.node?.remove();
                motionJobs.delete(card);
            }
            const meterEl = card.querySelector('.t-stock');
            if (meterEl)
                meterEl.outerHTML = meter(item);
            const actionBox = card.querySelector('.v6-actions');
            if (actionBox && (r(item.route?.stock)?.qty === 0 || actionBox.classList.contains('c12-empty'))) {
                actionBox.outerHTML = actions(item);
            }
            const feedback = card.querySelector('.v6-receipt');
            if (feedback)
                feedback.innerHTML = tapReceipt(item);
            for (const b of card.querySelectorAll('[data-act="quick"]')) {
                const source = r(b.dataset.source);
                b.disabled = !source || source.qty === null || source.quality !== 'exact' || source.qty < Number(b.dataset.qty) || !place(b.dataset.target);
            }
        }
        updateStorage();
        icons();
    }
    async function quickTap(item, n, key, route) {
        if (orderContext && typeof S.connection.activeWork?.imPreisEnthalten !== 'boolean') {
            amount(item.id, 'take');
            return;
        }
        const before = r(route.stock)?.qty, run = runFor(item), runId = run?.id || M.id('run'), next = M.quick(S, item.id, n, key, runId, route, orderContext);
        await put(next);
        activeRuns.set(item.id, runId);
        refreshTap(item);
        celebrate(item, n, before);
    }
    async function completeIssue(pid, n, key, imPreisEnthalten) {
        const item = p(pid), before = r(item.route.stock)?.qty, run = runFor(item), runId = run?.id || M.id('run'), fromQr = scanContext?.product === pid;
        await put(M.quick(S, item.id, n, key, runId, item.route, orderContext,
            ...(typeof imPreisEnthalten === 'boolean' ? [imPreisEnthalten] : [])));
        activeRuns.set(item.id, runId);
        if (fromQr && await returnToRecognized()) {
            render();
            celebrate(p(pid), n, before);
            return;
        }
        close();
        render();
        if (fromQr)
            modal(COPY.text0308, '<div class="v6-recognized"><span>' + ico('check') + ' QR zugeordnet</span><b>' + esc(place(r(item.route.stock).place)?.name) + '</b></div>' + singleCard(p(pid)), btn(COPY.text0811, 'close', '', 't-full'));
        celebrate(p(pid), n, before);
    }
    function celebrate(item, n, before) {
        const cards = $$('[data-product="' + item.id + '"]'), dialog = $('.t-dialog[open]'), card = (dialog && cards.find(c => dialog.contains(c))) || cards[0];
        if (!card)
            return;
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const value = card.querySelector('.v7-stockvalue'), after = r(item.route.stock)?.qty;
        const previous = motionJobs.get(card);
        if (previous) {
            clearTimeout(previous.timeout);
            if (previous.raf)
                cancelAnimationFrame(previous.raf);
            previous.node?.remove();
        }
        if (reduce) {
            motionJobs.delete(card);
            return;
        }
        const node = document.createElement('div');
        node.className = 'v7-motion ' + (item.unit === 'l' ? 'v7-liquid' : 'v7-solid') + (/^bath/.test(item.route.to) ? ' v7-bath' : '');
        node.setAttribute('aria-hidden', 'true');
        const box = card.getBoundingClientRect(), button = card.querySelector('[data-act="quick"]')?.getBoundingClientRect(), width = box.width || 300;
        const startX = Math.min(50, width * .17), startY = card.classList.contains('t-single') ? 72 : 35, endX = Math.max(startX + 28, width - 84), endY = button && button.height ? button.top - box.top + button.height * .35 : 175;
        for (const [name, v] of Object.entries({ 'start-x': startX, 'start-y': startY, 'end-x': endX, 'end-y': endY, 'travel-x': endX - startX, 'travel-y': endY - startY }))
            node.style.setProperty('--' + name, v + 'px');
        node.innerHTML = '<span class="v7-motion-quantity">−' + esc(quantity(item, n)) + '</span><span class="v7-drop"><i class="v7-eye"></i><i class="v7-eye"></i><i class="v7-smile"></i></span><span class="v7-destination"><span class="v7-water"></span></span><span class="v7-splash s1"></span><span class="v7-splash s2"></span><span class="v7-splash s3"></span><span class="v7-plopp">' + (item.unit === 'l' ? COPY.text0812 : COPY.text0813) + '</span>';
        card.append(node);
        const job = { node, raf: null, timeout: setTimeout(() => {
                node.remove();
                if (motionJobs.get(card) === job)
                    motionJobs.delete(card);
            }, 1100) };
        motionJobs.set(card, job);
        if (value && typeof before === 'number' && typeof after === 'number' && window.requestAnimationFrame) {
            const start = performance.now();
            const frame = now => {
                if (!value.isConnected)
                    return;
                const fraction = Math.max(0, Math.min(1, (now - start) / 240));
                const amount = before + (after - before) * fraction;
                value.textContent = fmt(item.unit === COPY.text0633 ? Math.round(amount) : M.round(amount));
                if (fraction < 1)
                    job.raf = requestAnimationFrame(frame);
            };
            job.raf = requestAnimationFrame(frame);
        }
    }
    function settingsBase(pid) {
        const item = p(pid), displayUnit = item.unit === 'l' ? 'ml' : item.unit, str = n => n === null ? '' : String(n).replace('.', ','), show = n => str(item.unit === 'l' ? M.round(n * 1000) : n), stepValue = (item.steps || M.defaultSteps(item)).map(show).join('; '), values = M.quickAmounts(item);
        modal(COPY.text0814, '<div class="t-amountitem">' + art(item) + '<div><strong>' + esc(item.name + ' · ' + item.variant) + '</strong><span>' + esc(item.size) + COPY.text0815 + esc(unit(item)) + '<input id="v5-min" inputmode="decimal" value="' + str(item.min) + COPY.text0309 + esc(unit(item)) + '<input id="v5-target" inputmode="decimal" value="' + str(item.target) + COPY.text0816 + esc(displayUnit) + '</strong><div>' + [0, 1, 2].map((idx) => '<label class="t-field">' + (idx === 0 ? COPY.text0817 : COPY.text0818) + '<input data-quick-setting="' + esc(idx) + '" inputmode="decimal" value="' + (values[idx] === undefined ? '' : show(values[idx])) + COPY.text0819).join('') + COPY.text0310 + esc(displayUnit) + '<input id="v5-stops" value="' + esc(stepValue) + COPY.text0311 + btn(ico('sliders-horizontal') + COPY.text0820, 'business-settings', pidattrs(item)) + btn(ico('qr-code') + COPY.text0821, 'labels', pidattrs(item)) + btn(ico('move-right') + COPY.text0822, 'route', pidattrs(item)) + btn(ico('clipboard-check') + COPY.text0312, 'count-one', pidattrs(item)) + '</div>' + removalOptions(COPY.text0313, [['product', pid], ...S.stocks.filter(row => row.product === pid).map(row => ['stock', row.id])]), btn(COPY.text0314, 'save-settings', pidattrs(item), 't-primary t-full'));
    }
    const quantity = (item, n) => item.unit === 'l' ? fmt(M.round(n * 1000)) + ' ml' : fmt(n) + ' ' + unit(item);
    function runFor(item) { const id = activeRuns.get(item.id); return S.quickRuns.find(x => x.id === id && x.stock === item.route.stock && x.to === item.route.to); }
    function qrMarkup(code) {
        const label = S.labels.find(l => l.code === code);
        if (!label)
            return '';
        const matrix = QRCode.create(String(code), { errorCorrectionLevel: 'M' }).modules;
        const modules = [];
        for (let y = 0; y < matrix.size; y++) {
            for (let x = 0; x < matrix.size; x++) {
                if (matrix.get(y, x))
                    modules.push('M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z');
            }
        }
        const size = matrix.size + 8;
        const svg = COPY.text0823 + size + ' ' + size + COPY.text0824 + size + 'v' + size + 'H0z"/><path d="' + modules.join('') + '"/></svg>';
        return '<img class="v6-qr" width="144" height="144" src="data:image/svg+xml;base64,' + btoa(svg) + COPY.text0825;
    }
    function labelsDialogV12(pid = null) {
        printSelection = pid ? [{ kind: 'stock', target: p(pid).route.stock }] : null;
        printKey = M.id('print-command');
        printJobId = null;
        const item = pid ? p(pid) : null;
        const rows = pid ? [r(item.route.stock)] : S.stocks.filter(row => row.state === 'reserve' && p(row.product)?.group === group);
        modal(COPY.text0826, '<div class="v6-printhead"><span>' + ico('printer') + '</span><div><strong>' + esc(item ? item.name + ' · ' + item.variant : g(group)?.name) + COPY.text0315 + rows.map(row => { const it = p(row.product); return '<label class="v6-labelchoice"><input type="checkbox" data-label-kind="stock" data-label-target="' + esc(row.id) + '" checked>' + art(it) + '<span><strong>' + esc(it.name + ' · ' + it.variant) + '</strong><small>' + esc((it.size ? it.size + ' · ' : '') + place(row.place)?.name) + '</small></span></label>'; }).join('') + (!pid ? '<label class="v6-labelchoice"><input type="checkbox" data-label-kind="group" data-label-target="' + esc(group) + '"><span>' + ico('folder') + COPY.text0827 + esc(g(group)?.name) + COPY.text0828 : '') + '</div><div class="v6-printerstate">' + ico('printer') + (S.printer.connected ? COPY.text0316 : COPY.text0317) + COPY.text0829, btn(ico('qr-code') + COPY.text0830, 'print-labels', '', 't-primary t-full'));
    }
    function printResultV12() {
        const job = S.printJobs.find(j => j.id === printJobId);
        if (!job)
            return;
        const done = job.status === 'printed';
        modal(done ? COPY.text0318 : COPY.text0319, '<div class="v6-jobstatus ' + (done ? 'done' : '') + '">' + ico(done ? 'check' : 'printer') + '<strong>' + (done ? COPY.text0320 : COPY.text0321) + '</strong><span>' + job.labels.length + ' ' + (job.labels.length === 1 ? COPY.text0831 : COPY.text0832) + ' · ' + (done ? COPY.text0322 : COPY.text0323) + '</span></div><div class="v6-labelpreviews">' + job.labels.map(id => { const l = S.labels.find(l => l.id === id), target = M.labelTarget(S, l.code), it = target.kind === 'stock' ? p(target.product) : null; return '<article class="v6-paperlabel">' + qrMarkup(l.code) + '<div><small>' + (it ? 'VORRATSPLATZ · GESAMTMENGE' : COPY.text0833) + '</small><strong>' + esc(it ? it.name : g(target.group).name) + '</strong><b>' + esc(it ? it.variant : COPY.text0834) + '</b><span>' + esc(it ? it.size : '') + '</span><span>' + esc(it ? place(r(target.stock).place)?.name : '') + '</span><code>' + esc(l.id.slice(-8).toUpperCase()) + '</code></div>' + btn(ico('scan-line') + ' QR testen', 'test-qr', 'data-code="' + esc(l.code) + '"') + '</article>'; }).join('') + '</div>', done ? btn(COPY.text0835, 'close', '', 't-full') : btn(COPY.text0324, 'connect-printer', '', 't-primary t-full'));
    }
    async function openQrV12(code) {
        const target = (await callExternal({ kind: 'qr.resolve', code })).value;
        if (target.kind === 'group') {
            scanContext = null;
            group = target.group;
            family = groupIsAbrasive(group) ? 'belt' : 'all';
            if (qrIntent === 'count') {
                if (!S.inventory)
                    await put(M.startCount(S, 'group:' + group));
                else if (S.inventory.scope !== 'group:' + group && S.inventory.scope !== 'all')
                    throw Error(COPY.text0332);
                mode = 'count';
            }
            else
                mode = 'take';
            close();
            render();
            return;
        }
        const item = M.product(S, target.product);
        activeRuns.delete(target.product);
        scanContext = { product: target.product, stock: target.stock };
        group = item.group;
        family = groupIsAbrasive(group) ? item.family : 'all';
        if (qrIntent === 'count') {
            if (!S.inventory)
                await put(M.startCount(S, 'stock:' + target.stock));
            const idx = S.inventory.rows.findIndex(x => x.stock === target.stock);
            if (idx < 0)
                throw Error(COPY.text0333);
            mode = 'count';
            close();
            render();
            amount(item.id, 'count', idx);
            return;
        }
        close();
        mode = 'take';
        render();
        modal(COPY.text0308, '<div class="v6-recognized"><span>' + ico('check') + ' QR zugeordnet</span><b>' + esc(place(r(target.stock).place)?.name) + '</b></div>' + singleCard(p(item.id)), btn(COPY.text0811, 'close', '', 't-full'));
    }
    function actor() { return { id: session.actor.id, name: session.actor.name, permissions: { teamHistory: session.capabilities.seeTeamHistory, inventoryValues: session.capabilities.seePrices } }; }
    function rememberSettings(id) { const fields = $$('.t-dialog input'); settingsDrafts.set(id, fields.map(el => ({ id: el.id, quick: el.dataset.quickSetting, value: el.value, checked: el.checked }))); }
    function settingsModal(id) {
        settingsBase(id);
        for (const field of settingsDrafts.get(id) || []) {
            const el = field.id ? $('#' + field.id) : $('[data-quick-setting="' + field.quick + '"]');
            if (el) {
                el.value = field.value;
                el.checked = field.checked;
            }
        }
    }
    function personLabel(a) { return a?.name || COPY.text0334; }
    function removalTarget(kind, id) {
        const article = kind === 'product' ? p(id) : kind === 'stock' && r(id) ? p(r(id).product) : null;
        if (article) {
            const name = [displayLabel(article.name), article.variant, article.size].filter(Boolean).join(' · ');
            return kind === 'product' ? { type: COPY.text0663, name } :
                { type: COPY.text0837, name, path: displayPlacePath(r(id).place) };
        }
        if (kind === 'group' && g(id))
            return { type: COPY.text0667, name: displayLabel(g(id).name) };
        const node = kind === 'place' ? place(id) : kind === 'floor' ? S.floors.find(f => f.id === id) : null;
        if (!node)
            return null;
        const scope = kind + ':' + id;
        return { type: placeKind(scope), name: countPlaceName(scope),
            path: placeAncestry(scope).slice(0, -1).map(countPlaceName).join(' · ') };
    }
    function removalOptions(title, entries) {
        if (!session.capabilities.configure || !entries.length)
            return '';
        return '<details class="v15-manage-entry"><summary>' + esc(title) + '</summary><div>' +
            entries.map(([kind, id]) => {
                const target = removalTarget(kind, id);
                if (!target)
                    return '';
                const attrs = 'data-kind="' + esc(kind) + '" data-target="' + esc(id) + '"';
                const detail = [target.name, target.path].filter(Boolean).join(' · ');
                return btn('<strong>' + esc(target.type) + ' entfernen…</strong><small>' + esc(detail) + '</small>', 'remove-review', attrs, 'v15-remove-choice');
            }).join('') + '</div></details>';
    }
    function countRemovalEntry(row) {
        if (!row || !session.capabilities.configure || row.count !== null ||
            row.addedStockInInventory !== S.inventory?.id)
            return '';
        let kind = 'stock', id = row.stock;
        if (M.removalReason(S, kind, id)) {
            kind = 'product';
            id = row.product;
            if (M.removalReason(S, kind, id))
                return '';
        }
        return btn(kind === 'stock' ? COPY.text0335 : COPY.text0336, 'remove-review', 'data-kind="' + esc(kind) + '" data-target="' + esc(id) + '"', 'v15-count-remove');
    }
    function reviewRemoval(kind, id) {
        if (!session.capabilities.configure)
            throw Error(COPY.text0337);
        const target = removalTarget(kind, id);
        if (!target)
            throw Error(COPY.text0338);
        const reason = M.removalReason(S, kind, id);
        const attrs = 'data-kind="' + esc(kind) + '" data-target="' + esc(id) + '"';
        const body = '<div class="v15-remove-target"><strong>' + esc(target.name) + '</strong>' +
            (target.path ? '<span>' + esc(target.path) + '</span>' : '') + '</div>' +
            (reason ? '<p class="v15-remove-reason" role="status">' + esc(reason) + '</p>' : '');
        modal(target.type + (reason ? ' bleibt erhalten' : ' entfernen?'), body, btn(reason ? COPY.text0743 : COPY.text0838, 'dialog-back', '', 't-primary v15-remove-cancel') +
            (reason ? '' : btn(target.type + ' entfernen', 'remove-confirm', attrs, 'v15-remove-final')));
        $('.v15-remove-cancel')?.focus({ preventScroll: true });
    }
    async function commitRemoval(kind, id) {
        if (!session.capabilities.configure)
            throw Error(COPY.text0337);
        if (navCurrent?.name !== COPY.text0839 || navCurrent.args[0] !== kind || navCurrent.args[1] !== id)
            return;
        const target = removalTarget(kind, id);
        if (!target)
            throw Error(COPY.text0338);
        const reason = M.removalReason(S, kind, id);
        if (reason) {
            await reviewRemoval(kind, id);
            return;
        }
        const isLocation = kind === 'place' || kind === 'floor';
        const fromCountEntry = mode === 'count' && !isLocation && navParents.some(frame => frame.view?.qbox?.mode === 'count');
        const scope = kind + ':' + id;
        const parentScope = isLocation ? parentOfCount(scope) : null;
        await put(M.removeEntry(S, kind, id));
        if (fromCountEntry && !S.inventory) {
            walk = { id: null, done: new Set() };
            countLanding = !countView.startsWith('place:');
        }
        if (kind === 'product')
            settingsDrafts.delete(id);
        if (isLocation) {
            walk?.done.delete(scope);
            if (parkedInventory?.page.countView === scope)
                parkedInventory = null;
            if (countView === scope) {
                countView = parentScope;
                countLanding = !parentScope.startsWith('place:');
            }
        }
        if ((kind === 'stock' && scanContext?.stock === id) || (kind === 'product' && scanContext?.product === id))
            scanContext = null;
        if (kind === 'group' && group === id) {
            group = S.groups[0]?.id || '';
            family = groupIsAbrasive(group) && S.products.some(x => x.group === group && x.family === 'belt') ? 'belt' : 'all';
        }
        // A removed screen cannot stay in the Back stack. Keep surviving ancestors and their drafts.
        const ancestor = navParents.findLastIndex(frame => kind === 'stock' ? [COPY.text0840, 'locations'].includes(frame.name) :
            kind === 'group' ? frame.name === COPY.text0841 :
                isLocation ? frame.name === 'locations' && (frame.args[0] || 'all') === parentScope && (frame.args[1] || 'manage') === 'manage' :
                    frame.name === 'locations' || frame.name === COPY.text0841);
        render();
        if (fromCountEntry) {
            close();
            render();
        }
        else if (ancestor >= 0) {
            const frame = navParents[ancestor];
            navParents = navParents.slice(0, ancestor);
            await restoreNavigation(frame);
        }
        else {
            close();
            if (isLocation && mode === 'count') {
                countView = parentScope;
                countLanding = !parentScope.startsWith('place:');
                render();
                if (countLanding)
                    await openCountPicker(parentScope);
            }
            else if (isLocation)
                await locations(parentScope, 'manage');
        }
        const status = root.ownerDocument.createElement('div');
        status.className = 'v15-remove-notice';
        status.setAttribute('role', 'status');
        status.textContent = target.name + ' · entfernt';
        const surface = $('.t-dialog[open] .t-modalbody') || $('.t-main');
        surface.querySelector('.v15-remove-notice')?.remove();
        surface.prepend(status);
        setTimeout(() => status.remove(), 4500);
    }
    function timeLabel(t) { return t ? new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: COPY.text0842 }) : COPY.text0339; }
    function modal(title, body, footer = '') {
        stopCamera();
        const d = $('.t-dialog'), back = newForm?.step === 2 ? btn(ico('chevron-left'), 'new-back', COPY.text0340, 'v9-back') : dialogReturn ? btn(ico('chevron-left'), 'dialog-back', COPY.text0843, 'v9-back') : '';
        d.classList.remove('c12-count', 'inventur-handy');
        d.innerHTML = '<div class="t-modalhead">' + back + '<h2 id="t-dialog-title">' + esc(title) + '</h2>' + btn(ico('x'), 'close', COPY.text0341) + '</div><div class="t-modalbody">' + body + '<div class="t-modalerror" role="alert"></div></div>' + (footer ? '<div class="t-modalfoot">' + footer + '</div>' : '');
        drawDialogDock(root, d, { mode, inventory: S.inventory, button: btn, icon: ico });
        if (!d.open)
            d.showModal();
        icons();
        if (typeof decorateNavigation === 'function')
            decorateNavigation();
    }
    function render() {
        const labels = { take: COPY.text0786, count: COPY.text0741, inbox: COPY.text0844, receive: COPY.text0342, history: COPY.text0845, report: COPY.text0846 }, label = labels[mode] || COPY.text0670;
        const content = mode === 'take' ? catalogue() : mode === 'receive' ? '<div class="v5-back">' + btn(COPY.text0786, 'mode', 'data-mode="take"') + COPY.text0343 + catalogue() : mode === 'count' ? inventoryView() : mode === 'inbox' ? purchaseInbox() + importView() : mode === 'report' ? reportView() : history();
        $('.t-app').innerHTML = '<div class="t-shell"><div class="t-main"><header class="v5-head">' + (mode !== 'take' ? btn(ico('chevron-left'), 'mode', COPY.text0344, 'v5-icon v9-home') : '') + '<h1>' + (mode === 'report' ? COPY.text0741 : mode === 'history' ? COPY.text0847 : mode === 'inbox' ? COPY.text0848 : COPY.text0670) + '</h1><span class="v5-mode">' + label + '</span>' + btn('<span class="v9-avatar">' + esc(actor().name.slice(0, 1)) + '</span><span>' + esc(actor().name) + '</span>', 'person', COPY.text0345, 'v9-person') + btn(ico('scan-line'), 'scan-qr', 'aria-label="QR scannen"', 'v5-icon') + btn(ico('ellipsis') + (S.inventory ? COPY.text0346 : ''), 'more', COPY.text0745, 'v5-icon') + '</header>' + (notice ? '<div class="t-notice" role="status">' + ico('check') + '<strong>' + esc(notice.label) + '</strong>' + btn(COPY.text0849, 'undo-event', 'data-event="' + esc(notice.event) + '"') + '</div>' : '') + (error ? '<div class="t-error" role="alert">' + ico('triangle-alert') + esc(error) + '</div>' : '') + orderBanner() + content + '<footer class="t-footer"><span>' + storageMarkup() + '</span>' + (mode === 'history' || (mode === 'count' && content.includes('inv-entry-actions')) ? '' : btn(ico('history') + COPY.text0850, 'mode', 'data-mode="history"')) + '</footer></div></div>';
        drawMobileMenu(root, { mode, inventory: S.inventory, activeReport, button: btn, icon: ico });
        icons();
    }
    function menuAction(icon, title, action, attrs = '', detail = '') {
        return btn(ico(icon) + '<span><strong>' + esc(title) + '</strong>' +
            (detail ? '<small>' + esc(detail) + '</small>' : '') + '</span>', action, attrs);
    }
    function menuSection(title, actions) {
        return '<section class="v15-menu-section"><h3>' + esc(title) +
            '</h3><div class="v5-menu">' + actions.filter(Boolean).join('') + '</div></section>';
    }
    function mobileCountMenu() {
        const scope = currentCountScope() || 'all';
        const archived = mode === 'report' && (!S.inventory || S.inventory.id !== activeReport);
        const active = Boolean(S.inventory) && !archived;
        const actions = [
            !archived && mode === 'count' && session.capabilities.configure && /^(place|floor):/.test(scope) &&
                menuAction('settings', placeKind(scope) + ' verwalten', 'manage-count-place', 'data-scope="' + esc(scope) + '"', countPlaceName(scope)),
            !archived && session.capabilities.count && menuAction('qr-code', COPY.text0347, 'v14-qr-create', 'data-scope="' + esc(scope) + '"', countPlaceName(scope).replace(/^TEST\s+/i, '')),
            active && mode === 'count' && menuAction('chart-no-axes-combined', COPY.text0348, 'v15-analysis'),
            S.inventurAktiv && menuAction('history', INVENTUR.archiv.titel, 'inventory-archive'),
            menuAction('arrow-left', active ? COPY.text0349 : COPY.text0851, 'v15-to-material')
        ];
        modal(COPY.text0748, '<div class="v5-menu v15-inventory-options">' + actions.filter(Boolean).join('') + '</div>');
    }
    function more() {
        if (mode === 'count' || mode === 'report')
            return mobileCountMenu();
        dialogReturn = null;
        const rights = session.capabilities;
        const inventory = S.inventory;
        const familyForNew = groupIsAbrasive(group) ? family : (S.products.find(x => x.group === group)?.family || 'box');
        const toPage = target => 'data-mode="' + esc(target) + '" data-menu-page="' + esc(target) + '"';
        const menu = menuSection(COPY.text0852, [
            mode !== 'inbox' && menuAction('scan-line', COPY.text0350, 'mode', toPage('inbox')),
            rights.book && mode !== 'receive' && menuAction('package-plus', COPY.text0342, 'mode', toPage('receive')),
            menuAction('truck', COPY.text0351, 'purchases'),
            (rights.book || orderContext) && menuAction('link', orderContext ? COPY.text0853 : COPY.text0352, orderContext ? 'order-open' : 'host-orders', '', orderContext || COPY.text0353)
        ]) + menuSection(COPY.text0354, [
            rights.count && menuAction('clipboard-check', inventory ? COPY.text0355 : COPY.text0356, 'mode', toPage('count'), inventory ? inventory.rows.filter(r => r.count !== null).length + ' / ' + inventory.rows.length + COPY.text0854 : ''),
            mode !== 'history' && menuAction('history', COPY.text0358, 'mode', toPage('history')),
            rights.seePrices && menuAction('chart-no-axes-combined', COPY.text0359, 'cost-statistics', '', COPY.text0360),
            S.inventurAktiv && menuAction('history', INVENTUR.archiv.titel, 'inventory-archive')
        ]) + menuSection(COPY.text0362, [
            rights.configure && menuAction('plus', COPY.text0363, 'new', 'data-family="' + esc(familyForNew) + '"'),
            rights.configure && menuAction('grid-2x2', COPY.text0278, 'new-group'),
            menuAction('map-pin', rights.configure ? COPY.text0364 : COPY.text0365, 'locations'),
            rights.count && menuAction('printer', COPY.text0366, 'labels', '', String(g(group)?.name || ''))
        ]);
        modal(COPY.text0855, '<div class="v15-functions">' + menu + '</div>');
    }
    let archivKoepfe = [];
    async function inventurArchiv() {
        archivKoepfe = (await callExternal({ kind: 'inventory.archive' })).value;
        const zeilen = archivKoepfe.map(kopf => btn(
            '<span>' + ico('clipboard-check') + '<span><strong>' + esc(kopf.stichtag) + '</strong><small>' +
            esc(timeLabel(kopf.abschlussZeit)) + '</small></span></span>' + ico('chevron-right'),
            'inventory-archive-entry', 'data-report="' + esc(kopf.id) + '"', 'v9-archive'));
        modal(INVENTUR.archiv.titel, zeilen.length ? '<div class="v9-archives">' + zeilen.join('') + '</div>' :
            '<p>' + esc(INVENTUR.archiv.leer) + '</p>', btn(INVENTUR.archiv.zurInventur, 'inventory-archive-back', '', 't-full'));
    }
    function inventurArchivEintrag(id) {
        const kopf = archivKoepfe.find(zeile => zeile.id === id);
        if (!kopf)
            throw Error(INVENTUR.belegt);
        modal(kopf.stichtag, '<div class="v9-proof"><span>' + ico('clock-3') + esc(timeLabel(kopf.abschlussZeit)) +
            '</span>' + (kopf.wer ? '<span>' + ico('user-round') + esc(kopf.wer) + '</span>' : '') + '</div>',
            session.capabilities.seePrices ? btn(INVENTUR.archiv.csv, 'inventory-archive-csv',
                'data-report="' + esc(id) + '"', 't-primary t-full') : '');
    }
    let functionMenuOrigin = null;
    function captureMenuDestination(event) {
        const item = event.target.closest?.('.v15-functions [data-menu-page], .inv-entry-list [data-menu-page]');
        if (item && !item.disabled) {
            functionMenuOrigin = { page: pageFrame(), fromEntry: Boolean(item.closest('.inv-entry-list')), target: item.dataset.menuPage, action: item.dataset.act,
                scroll: $('.t-modalbody')?.scrollTop || 0 };
        }
    }
    root.addEventListener('click', captureMenuDestination, true);
    listeners.push(() => root.removeEventListener('click', captureMenuDestination, true));
    function returnToFunctionMenu() {
        const origin = functionMenuOrigin;
        if (!origin || origin.target !== mode)
            return false;
        functionMenuOrigin = null;
        close();
        restorePage(origin.page);
        if (origin.fromEntry) {
            render();
            root.querySelector('.inv-entry-list [data-menu-page="history"]')?.focus({ preventScroll: true });
            return true;
        }
        more();
        const item = [...root.querySelectorAll('.v15-functions [data-menu-page]')].find(el => el.dataset.menuPage === origin.target && el.dataset.act === origin.action);
        item?.focus({ preventScroll: true });
        const body = $('.t-modalbody');
        if (body)
            body.scrollTop = origin.scroll;
        return true;
    }
    function peopleDialog() { modal(COPY.text0856, '<div class="v9-people"><strong>' + esc(session.actor.name) + '</strong></div>', btn(COPY.text0743, 'dialog-back', '', 't-full')); }
    function history() {
        const events = M.visibleEvents(S, actorId).filter(e => historyFilter === 'all' || e.actor?.id === actorId);
        return '<section class="v9-history"><div class="v9-historyhead"><div class="v9-segments">' + btn(COPY.text0857, 'history-filter', 'data-filter="all"' + (!actor().permissions.teamHistory ? ' disabled' : ''), historyFilter === 'all' ? 'selected' : '') + btn(COPY.text0858, 'history-filter', 'data-filter="mine"', historyFilter === 'mine' ? 'selected' : '') + '</div><span>' + events.length + COPY.text0859 + [...events].reverse().map(e => {
            const historicalItem = e.product ? M.historyProduct(S, e.product) : null;
            return '<button class="v9-ledgerrow" data-act="event-detail" data-event="' + esc(e.id) + '"><span class="v9-eventicon ' + e.type + '">' + ico(e.type === 'reverse' ? 'undo-2' : e.type === 'receipt' ? 'package-plus' : e.type === 'inventory' ? 'clipboard-check' : e.type === 'count' ? 'list-check' : 'package-open') + '</span><span><strong>' + esc(e.label) + '</strong><small>' + esc(e.product ? (historicalItem?.name || COPY.text0663) + (historicalItem?.variant ? ' · ' + historicalItem.variant : '') : e.inventory ? COPY.text0741 : e.lines ? e.lines.length + COPY.text0860 : '') + '</small></span><strong class="v9-ledgerqty">' + (e.qty !== undefined && e.qty !== null && historicalItem ? esc(fmt(e.qty) + ' ' + unit(historicalItem)) : e.type === 'count-reopened' ? COPY.text0861 : '') + '</strong><span class="v9-ledgerwho"><b>' + esc(personLabel(e.actor)) + '</b><small>' + timeLabel(e.at) + '</small></span>' + ico('chevron-right') + '</button>';
        }).join('') + (!events.length ? '<div class="v9-empty">' + ico('history') + COPY.text0367 : '') + '</div></section>';
    }
    function eventDetail(id) {
        const e = M.visibleEvents(S, actorId).find(x => x.id === id);
        if (!e)
            throw Error(COPY.text0368);
        const historicalItem = e.product ? M.historyProduct(S, e.product) : null;
        const countReopened = e.type === 'count-reopened' && Number.isFinite(e.previousCount);
        const previousValue = !countReopened ? '' : historicalItem ? quantity(historicalItem, e.previousCount) : fmt(e.previousCount);
        const visibleCounter = e.previousActor && (actor().permissions.teamHistory || e.previousActor.id === actorId);
        const priorStamp = countReopened ? [visibleCounter ? esc(personLabel(e.previousActor)) : '',
            e.previousAt ? timeLabel(e.previousAt) : ''].filter(Boolean).join(' · ') : '';
        const beforeAfter = countReopened ? COPY.text0862 +
            esc(previousValue) + ' ' + ico('chevron-right') + COPY.text0863 +
            (priorStamp ? COPY.text0369 + priorStamp + '</span></div>' : '') + '</div>' : '';
        const original = e.reverses ? S.events.find(x => x.id === e.reverses) : null;
        dialogReturn = 'history';
        modal(e.label, '<div class="v9-proof"><span>' + ico('user-round') + esc(personLabel(e.actor)) + '</span><span>' + ico('clock-3') + timeLabel(e.at) + '</span></div>' + (historicalItem ? '<div class="t-amountitem">' + (historicalItem.shape ? art(historicalItem) : '') + '<div><strong>' + esc([historicalItem.name, historicalItem.variant].filter(Boolean).join(' · ')) + '</strong><span>' + esc(e.qty === undefined ? '' : fmt(e.qty) + ' ' + unit(historicalItem)) + '</span></div></div>' : '') + (e.changes?.length ? '<div class="v9-changes">' + e.changes.map(c => { const pr = M.historyProduct(S, c.after?.product || c.before?.product); return '<div><span>' + esc(place(c.after?.place || c.before?.place)?.name) + '</span><strong>' + fmt(c.before?.qty ?? null) + ' ' + esc(pr ? unit(pr) : '') + ' ' + ico('chevron-right') + ' ' + fmt(c.after?.qty ?? null) + ' ' + esc(unit(historicalItem)) + '</strong></div>'; }).join('') + '</div>' : '') + beforeAfter + (e.type === 'count' && historicalItem && e.previousCount != null ? COPY.text0370 + fmt(e.previousCount) + ' ' + ico('chevron-right') + ' ' + fmt(e.qty) + ' ' + esc(unit(historicalItem)) + '</strong></div></div>' : '') + (e.type === 'count' ? COPY.text0371 : '') + (original ? COPY.text0864 + esc(personLabel(original.actor)) + ' · ' + timeLabel(original.at) + '</div>' : '') + showCostProof(e) + COPY.text0865 + esc(e.id) + '</code></details>', (e.inventory && S.archives.some(inv => inv.id === e.inventory) ? btn(COPY.compareInventory, 'open-compare', 'data-report="' + esc(e.inventory) + '"', 't-primary t-full') : '') + (['issue', 'receipt'].includes(e.type) && !S.events.some(x => x.reverses === id) ? btn(COPY.text0244, 'undo-event', 'data-event="' + esc(id) + '"', 't-full') : '') + btn(COPY.text0373, 'dialog-back', '', 't-full'));
    }
    function money(n) { return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n); }
    function metric(n, label, icon, tone, filter) { return btn('<span>' + ico(icon) + esc(label) + '</span><strong>' + n + '</strong>', 'report-filter', 'data-filter="' + esc(filter) + '" aria-pressed="' + (reportFilter === filter) + '"', 'v9-metric ' + tone); }
    function reportDetail(reportId, stockId) {
        const report = M.analysis(reportState(), reportId, actorId), row = report.rows.find(r => r.stock === stockId);
        if (!row)
            throw Error(COPY.text0021);
        detailReport = reportId;
        detailStock = stockId;
        dialogReturn = 'report';
        const related = M.visibleEvents(reportState(), actorId).filter(e => (e.stock === stockId || e.changes?.some(c => c.id === stockId)) && (!report.closedAt || e.at <= report.closedAt)).slice(-6).reverse();
        modal(row.name + ' · ' + row.variant, COPY.text0866 + fmt(row.expected) + ' <small>' + esc(row.unit) + COPY.text0867 + fmt(row.count) + ' <small>' + esc(row.unit) + '</small></strong></div><div class="' + row.status + COPY.text0868 + (row.delta === null ? COPY.text0861 : (row.delta > 0 ? '+' : '') + fmt(row.delta)) + '</strong></div></div><div class="v9-proof"><span>' + ico('user-round') + esc(personLabel(row.countedBy)) + '</span><span>' + ico('clock-3') + timeLabel(row.countedAt) + '</span></div>' + (row.status === 'conflict' ? '<div class="v9-context">' + ico('refresh-cw') + (row.addedDuringCount ? COPY.text0374 : COPY.text0375) + '</div>' : '') + (row.status === 'basis' ? '<div class="v9-context">' + ico('circle-help') + '' + (row.quality === 'estimate' ? COPY.text0376 : COPY.text0377) + '</div>' : '') + (row.basisChanges?.length ? '<div class="v9-context">' + ico('refresh-cw') + COPY.text0378 + fmt(row.basisChanges.at(-1).expectedBefore) + ' auf ' + fmt(row.expected) + ' ' + esc(row.unit) + '.</div>' : '') + (row.value !== null && actor().permissions.inventoryValues ? COPY.text0379 + money(row.value) + '</strong></div>' : '') + (['less', 'more'].includes(row.status) ? COPY.text0380 + esc(row.noteLabel || COPY.text0141) + '</span></div><div class="v9-reasons">' + M.reasons.map(([id, label]) => btn(label, 'reason', 'data-reason="' + esc(id) + '" aria-pressed="' + (row.note?.code === id) + '"', row.note?.code === id ? 'selected' : '')).join('') + '</div>' + (row.note ? '<div class="v9-noteaudit">' + esc(personLabel(row.note.actor)) + ' · ' + timeLabel(row.note.at) + COPY.text0381 : '') : '') + COPY.text0869 + related.length + '</summary>' + related.map(e => '<div><span><b>' + esc(e.label) + '</b><small>' + esc(personLabel(e.actor)) + ' · ' + timeLabel(e.at) + '</small></span><strong>' + (e.qty !== null && e.qty !== undefined ? fmt(e.qty) + ' ' + esc(row.unit) : '') + '</strong></div>').join('') + (!related.length ? COPY.text0382 : '') + '</details>' + (reportState().annotations.filter(n => n.inventory === reportId && n.stock === stockId).length > 1 ? COPY.text0870 + reportState().annotations.filter(n => n.inventory === reportId && n.stock === stockId).map(n => '<p>' + esc(M.reasons.find(r => r[0] === n.code)?.[1]) + ' · ' + esc(personLabel(n.actor)) + ' · ' + timeLabel(n.at) + '</p>').join('') + '</details>' : ''), (report.active ? (row.status === 'conflict' ? btn(COPY.text0383, 'refresh-count', '', 't-primary t-full') : btn(COPY.text0384, 'recount-report', 'data-stock="' + esc(stockId) + '"', 't-full')) : btn(COPY.text0871, 'correct-count', 'data-stock="' + esc(stockId) + '"', 't-full')) + btn(COPY.text0385, 'dialog-back', '', 't-full'));
    }
    function reportProof(id) { const report = M.analysis(reportState(), id, actorId); dialogReturn = 'report'; modal(COPY.text0872, COPY.text0873 + esc(personLabel(report.startedBy)) + '</strong><small>' + timeLabel(report.startedAt) + COPY.text0874 + esc(personLabel(report.closedBy)) + '</strong><small>' + timeLabel(report.closedAt) + COPY.text0386 + esc([...new Set(report.rows.map(r => personLabel(r.countedBy)))].join(', ')) + COPY.text0875 + esc(id) + '</code></details>', btn(COPY.text0385, 'dialog-back', '', 't-full')); }
    function rememberNew() {
        if (!newForm)
            return;
        const f = newForm;
        f.name = $('#t-new-name')?.value || f.name;
        f.variant = $('#t-new-variant')?.value ?? f.variant;
        f.size = $('#t-new-size')?.value ?? f.size;
        if ($('#t-new-pack')) {
            f.packText = $('#t-new-pack').value;
            f.qtyText = $('#t-new-qty').value;
            f.unknown = $('#t-new-unknown').checked;
            f.packageKind = $('#t-new-kind').value;
            f.place = $('#t-new-place').value;
            f.to = $('#t-new-target').value;
        }
    }
    function drawNew() {
        const f = newForm, abrasive = ['belt', 'disc'].includes(f.family);
        if (f.step === 1) {
            const suggestions = abrasive ? ['60', '80', '120', '180', '240', '320', '400'].filter(k => !S.products.some(p => p.family === f.family && p.variant === 'P' + k && p.size === f.size)).slice(0, 4) : [];
            modal(abrasive ? COPY.text0876 : COPY.text0387, '<div class="v9-guide"><span class="active">' + ico('scan-line') + COPY.text0877 + ico('package') + COPY.text0878 + ico('folder') + esc(g(f.group)?.name) + ' · ' + esc(f.unit) + '</div><button type="button" class="t-photo" data-act="capture-label">' + (photo ? '<img src="' + photo + COPY.text0879 : ico('camera') + COPY.text0388) + '</button>' + (!abrasive || !f.name ? COPY.text0880 + esc(f.name) + COPY.text0881 : '<h3>' + esc(f.name) + '</h3>') + '<label class="t-field">' + (abrasive ? COPY.text0882 : COPY.text0883) + '<input id="t-new-variant" value="' + esc(f.variant) + '" ' + (abrasive ? 'inputmode="numeric" placeholder="180"' : COPY.text0389) + '></label>' + (suggestions.length ? '<div class="v9-suggestions">' + suggestions.map(k => btn('P' + k, 'suggest-variant', 'data-value="' + esc(k) + '"')).join('') + '</div>' : '') + (abrasive ? '<label class="t-field">' + (f.family === 'belt' ? COPY.text0884 : COPY.text0885) + '<input id="t-new-size" value="' + esc(f.size) + '"></label>' : '') + COPY.text0390, btn(COPY.text0391, 'new-next', '', 't-primary t-full'));
            updateDuplicate();
        }
        else
            modal(COPY.text0392, '<div class="v9-guide"><span>' + ico('check') + COPY.text0886 + ico('package') + COPY.text0887 + esc(f.name + ' · ' + f.variant) + COPY.text0888 + (f.unit === 'l' ? [COPY.text0889, COPY.text0890, COPY.text0891] : [COPY.text0644, COPY.text0892, COPY.text0893]).map(x => '<option ' + (x === f.packageKind ? 'selected' : '') + '>' + x + '</option>').join('') + COPY.text0894 + esc(f.unit) + '<input id="t-new-pack" inputmode="decimal" value="' + esc(f.packText ?? String(f.pack).replace('.', ',')) + COPY.text0393 + esc(f.unit) + '<input id="t-new-qty" inputmode="decimal" value="' + esc(f.qtyText || '') + '" ' + (f.unknown ? 'disabled' : '') + COPY.text0895 + btn(COPY.text0896, 'new-add-pack') + btn('+ 1 ' + esc(f.unit), 'new-add-unit') + '</div><label class="t-check"><input id="t-new-unknown" type="checkbox" ' + (f.unknown ? 'checked' : '') + COPY.text0394 + S.places.filter(x => !x.id.startsWith('bath')).map(x => '<option value="' + esc(x.id) + '" ' + (x.id === f.place ? 'selected' : '') + '>' + esc(displayPlacePath(x.id)) + '</option>').join('') + COPY.text0395 + S.places.filter(x => x.id !== f.place).map(x => '<option value="' + esc(x.id) + '" ' + ((f.to || (abrasive ? 'grind' : '')) === x.id ? 'selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></label></details>', btn(COPY.text0396, 'save-new', '', 't-primary t-full'));
    }
    function updateDuplicate() {
        if (!newForm || newForm.step !== 1 || !$('#v9-duplicate'))
            return;
        const f = newForm, name = $('#t-new-name')?.value || f.name, raw = $('#t-new-variant')?.value || '', variant = ['belt', 'disc'].includes(f.family) && /^\d+$/.test(raw.trim()) ? 'P' + raw.trim() : raw, size = $('#t-new-size')?.value || f.size;
        const found = S.products.find(p => M.identity(p) === M.identity({ name, variant, size, unit: f.unit }));
        $('#v9-duplicate').innerHTML = found ? '<div class="v9-context">' + ico('check') + COPY.text0397 + esc(found.variant) + btn(COPY.text0897, 'open-existing', 'data-id="' + esc(found.id) + '"') + '</div>' : '';
        const next = $('[data-act="new-next"]');
        if (next)
            next.disabled = !!found;
        icons();
    }
    function reportState() { return S; }
    function inventoryView() {
        const content = inventoryBase();
        if (S.inventory)
            return content;
        const start = content.split('<section class="t-countarchive">')[0];
        return start + '<div class="v9-archives">' + [...S.archives].reverse().map(inv => { const report = M.analysis(S, inv.id, actorId); return btn('<span>' + ico('clipboard-check') + '<span><strong>' + esc(inv.scope.startsWith('group:') ? g(inv.scope.slice(6))?.name : inv.scope.startsWith('stock:') ? report.rows[0]?.name : place(inv.scope)?.name || COPY.text0775) + '</strong><small>' + timeLabel(inv.closedAt) + ' · ' + report.match + ' stimmen · ' + (report.less + report.more) + ' abweichend · ' + report.basis + ' offen · ' + COPY.compareInventory + '</small></span></span>' + ico('chevron-right'), 'open-compare', 'data-report="' + esc(inv.id) + '"', 'v9-archive'); }).join('') + '</div>';
    }
    function reportNeeds() { const state = reportState(), report = M.analysis(state, activeReport, actorId); dialogReturn = 'report'; modal(report.active ? COPY.text0398 : COPY.text0898, '<div class="v9-context">' + ico('package-search') + (report.active ? COPY.text0399 : COPY.text0400) + '</div><div class="v9-changes">' + report.needs.map(n => { const item = M.product(state, n.product); return '<div><span><b>' + esc(item.name + ' · ' + item.variant) + '</b><small style="display:block">' + (n.incoming ? fmt(n.incoming) + ' ' + esc(item.unit) + ' unterwegs' : COPY.text0401) + '</small></span><strong>' + (n.check ? COPY.text0283 : fmt(n.qty) + ' ' + esc(item.unit)) + '</strong></div>'; }).join('') + COPY.text0402, btn(COPY.text0385, 'dialog-back', '', 't-full')); }
    listen(root, 'click', e => {
        const button = e.target.closest('button[data-act]');
        if (!button)
            return;
        const title = $('#t-dialog-title')?.textContent;
        if ($('.t-dialog').open && title === COPY.text0855 && !['close', 'dialog-back'].includes(button.dataset.act))
            dialogReturn = 'more';
        else if ($('.t-dialog').open && title === COPY.text0814 && ['route', 'labels', 'count-one'].includes(button.dataset.act)) {
            rememberSettings(button.dataset.id);
            dialogReturn = { settings: button.dataset.id };
        }
    }, true);
    listen(root, 'input', e => {
        if (['t-new-name', 't-new-variant', 't-new-size'].includes(e.target.id))
            updateDuplicate();
    });
    const modalDialog = $('.t-dialog');
    function queueDismissal() {
        const frame = navCurrent, title = modalDialog.querySelector('.t-modalhead');
        const task = async () => {
            if (destroyed || !modalDialog.open || navCurrent !== frame || modalDialog.querySelector('.t-modalhead') !== title)
                return;
            await navigateBack();
            hostDecorate();
        };
        chain = chain.then(task, task).catch(fail);
    }
    listeners.push(bindBackdropDismiss(modalDialog, queueDismissal));
    let zaehlblattGeste = null;
    listen(modalDialog, 'pointerdown', event => {
        if (!event.isPrimary || !modalDialog.classList.contains('inventur-handy') ||
            event.target.closest('button, input, summary, #inventur-buchungen')) return;
        zaehlblattGeste = { id: event.pointerId, x: event.clientX, y: event.clientY,
            griff: Boolean(event.target.closest('.inventur-griff')) };
    });
    listen(modalDialog, 'pointercancel', () => { zaehlblattGeste = null; });
    listen(modalDialog, 'pointerup', event => {
        const start = zaehlblattGeste;
        zaehlblattGeste = null;
        if (!start || start.id !== event.pointerId) return;
        const x = event.clientX - start.x, y = event.clientY - start.y;
        if ((start.griff && y > 45 && Math.abs(x) < 38) || (x > 70 && Math.abs(y) < 32)) queueDismissal();
    });
    listen(root, 'click', async (event) => {
        const el = event.target.closest('button[data-act]');
        if (!el || el.disabled)
            return;
        const a = el.dataset.act, id = el.dataset.id;
        error = '';
        try {
            switch (a) {
                case 'retry-storage':
                    await retryStorage();
                    break;
                case 'labels':
                    qrIntent = mode === 'count' ? 'count' : 'take';
                    labelsDialog(id || null);
                    break;
                case 'print-labels': {
                    const selected = $$('[data-label-target]:checked').map(x => ({ kind: x.dataset.labelKind, target: x.dataset.labelTarget }));
                    await put(M.print(S, selected, printKey));
                    printJobId = S.printJobs.find(j => j.key === printKey).id;
                    printResult();
                    break;
                }
                case 'connect-printer':
                    await callExternal({ kind: 'labels.print', jobId: printJobId, requestId: printJobId });
                    printResult();
                    break;
                case 'scan-qr':
                    scanDialog();
                    break;
                case 'test-qr': {
                    const frame = navCurrent?.name === COPY.text0899 && navParents.at(-1);
                    const draft = frame?.view?.qbox;
                    if (frame?.name === 'amount' && draft?.mode === 'count') {
                        const target = (await callExternal({ kind: 'qr.resolve', code: el.dataset.code })).value;
                        if (target.kind === 'stock' && target.stock === S.inventory?.rows[draft.idx]?.stock) {
                            await navigateBack();
                            break;
                        }
                    }
                    await openQr(el.dataset.code);
                    break;
                }
                case 'scan-code':
                    await openQr($('#v6-scan-code').value);
                    break;
                case 'undo-quick': {
                    await put(M.undoQuick(S, el.dataset.run));
                    const run = S.quickRuns.find(x => x.id === el.dataset.run);
                    refreshTap(p(run.product));
                    break;
                }
                case 'person':
                    dialogReturn = null;
                    peopleDialog();
                    break;
                case 'dialog-back': {
                    const dest = dialogReturn;
                    dialogReturn = null;
                    if (dest === 'more') {
                        close();
                        more();
                    }
                    else if (dest?.settings) {
                        close();
                        settingsModal(dest.settings);
                    }
                    else {
                        close();
                        render();
                    }
                    break;
                }
                case 'history-filter':
                    historyFilter = el.dataset.filter;
                    render();
                    break;
                case 'event-detail':
                    eventDetail(el.dataset.event);
                    break;
                case 'open-report':
                    reportPanel = 'dashboard';
                    activeReport = el.dataset.report;
                    reportFilter = 'all';
                    mode = 'report';
                    close();
                    render();
                    break;
                case 'open-compare':
                    await callExternal({ kind: 'inventory.compare', inventoryId: el.dataset.report });
                    break;
                case 'inventory-archive':
                    await inventurArchiv();
                    break;
                case 'inventory-archive-entry':
                    await inventurArchivEintrag(el.dataset.report);
                    break;
                case 'inventory-archive-csv':
                    await callExternal({ kind: 'inventory.export', inventoryId: el.dataset.report, format: 'csv' });
                    break;
                case 'inventory-archive-back':
                    await navigateBack();
                    if (mode !== 'count') {
                        close();
                        mode = 'count';
                        render();
                    }
                    break;
                case 'report-filter':
                    reportFilter = el.dataset.filter;
                    reportPanel = 'list';
                    close();
                    render();
                    break;
                case 'dashboard-home':
                    reportPanel = 'dashboard';
                    dialogReturn = null;
                    close();
                    render();
                    break;
                case 'dashboard-list':
                    reportPanel = 'list';
                    reportFilter = 'all';
                    dialogReturn = null;
                    close();
                    render();
                    break;
                case 'dashboard-stock':
                    dashboardStock(el.dataset.filter);
                    break;
                case 'dashboard-product':
                    dashboardProduct(id);
                    break;
                case 'dashboard-values':
                    dashboardValues();
                    break;
                case 'workflow-help':
                    workflowHelp();
                    break;
                case 'dashboard-open-material': {
                    const item = p(id);
                    if (!item)
                        throw Error(COPY.text0153);
                    mode = 'take';
                    group = item.group;
                    family = groupIsAbrasive(group) ? item.family : 'all';
                    dialogReturn = null;
                    close();
                    render();
                    break;
                }
                case 'report-detail':
                    reportDetail(el.dataset.report, el.dataset.stock);
                    break;
                case 'report-proof':
                    reportProof(el.dataset.report);
                    break;
                case 'report-needs':
                    reportNeeds();
                    break;
                case 'reason': {
                    await put(M.setReason(S, detailReport, detailStock, el.dataset.reason));
                    render();
                    reportDetail(detailReport, detailStock);
                    break;
                }
                case 'recount-report': {
                    mode = 'count';
                    close();
                    render();
                    const index = S.inventory.rows.findIndex(r => r.stock === el.dataset.stock);
                    amount(S.inventory.rows[index].product, 'count', index);
                    break;
                }
                case 'resume-inventory':
                    mode = 'count';
                    close();
                    render();
                    break;
                case 'new-back':
                    rememberNew();
                    newForm.step = 1;
                    drawNew();
                    break;
                case 'suggest-variant':
                    $('#t-new-variant').value = el.dataset.value;
                    updateDuplicate();
                    break;
                case 'new-add-pack':
                case 'new-add-unit': {
                    const f = newForm, input = $('#t-new-qty');
                    if ($('#t-new-unknown').checked)
                        throw Error(COPY.text0403);
                    const current = input.value.trim() ? M.parseAmount(input.value, f.unit) : 0, n = a === 'new-add-pack' ? M.parseAmount($('#t-new-pack').value, f.unit) : 1;
                    input.value = String(M.round(current + n)).replace('.', ',');
                    break;
                }
                case 'open-existing':
                    openExistingDialog(id);
                    break;
                case 'more':
                    more();
                    break;
                case 'all-groups':
                    allGroups();
                    break;
                case 'choose-group':
                    scanContext = null;
                    activeRuns.clear();
                    group = id;
                    family = id === 'abrasive' ? 'belt' : 'all';
                    close();
                    render();
                    break;
                case 'settings':
                    dialogReturn = null;
                    settingsDrafts.delete(id);
                    settingsModal(id);
                    break;
                case 'save-settings': {
                    const item = p(id), text = $('#v5-stops').value;
                    if (!$('[data-quick-setting="0"]').value.trim())
                        throw Error(COPY.text0404);
                    await put(M.settings(S, id, { min: $('#v5-min').value.trim() === '' ? null : M.parseAmount($('#v5-min').value, item.unit), target: $('#v5-target').value.trim() === '' ? null : M.parseAmount($('#v5-target').value, item.unit), steps: text.split(';').map(v => M.parseAmount(v, item.unit === 'l' ? 'ml' : item.unit)), quickAmounts: $$('[data-quick-setting]').map(x => x.value.trim()).filter(Boolean).map(v => M.parseAmount(v, item.unit === 'l' ? 'ml' : item.unit)) }));
                    scanContext = null;
                    close();
                    render();
                    break;
                }
                case 'slider-stop':
                    selectStop(Number(el.dataset.index));
                    break;
                case 'slider-exact':
                    qbox.slider = false;
                    if (!qbox.stops.length)
                        qbox.text = '';
                    qbox.replaceOnKey = true;
                    drawAmount();
                    break;
                case 'confirm-import': {
                    const selected = $('#v5-group').value;
                    await put(M.confirmImport(S, importId, { groupId: selected === 'new' ? null : selected, groupName: $('#v5-newgroup').value, productId: $('#v5-existing').value || null, zeroConfirmed: $('#v5-first-stock').checked }));
                    render();
                    break;
                }
                case 'receive-import':
                    await put(M.receiveImport(S, importId));
                    render();
                    break;
                case 'count-import': {
                    if (S.inventory)
                        throw Error(COPY.text0405);
                    const next = M.startCount(S, 'stock:' + p(id).route.stock);
                    next.inventory.importId = importId;
                    await put(next);
                    returnToInbox = true;
                    mode = 'count';
                    render();
                    amount(id, 'count', 0);
                    break;
                }
                case 'mode':
                    dialogReturn = null;
                    scanContext = null;
                    activeRuns.clear();
                    close();
                    mode = el.dataset.mode;
                    notice = null;
                    render();
                    break;
                case 'group':
                    scanContext = null;
                    activeRuns.clear();
                    group = id;
                    family = id === 'abrasive' ? 'belt' : 'all';
                    render();
                    break;
                case 'family':
                    family = id;
                    render();
                    break;
                case 'quick':
                    await quickTap(p(id), Number(el.dataset.qty), M.id('command'), { stock: el.dataset.source, to: el.dataset.target });
                    break;
                case 'rearm':
                    successes.delete(id);
                    render();
                    break;
                case 'undo':
                case 'undo-event':
                case 'undo-doc':
                    await put(notice && notice.event === el.dataset.event
                        ? planner.prepareUndo(S, el.dataset.event) : M.undo(S, el.dataset.event));
                    if (notice?.event === el.dataset.event)
                        notice = null;
                    for (const [k, v] of successes)
                        if (v.event === el.dataset.event)
                            successes.delete(k);
                    dialogReturn = null;
                    close();
                    render();
                    break;
                case 'amount':
                    amount(id, el.dataset.mode);
                    break;
                case 'close':
                    dialogReturn = null;
                    scanContext = null;
                    close();
                    render();
                    break;
                case 'number': {
                    const key = el.dataset.key, field = qbox.pack ? qbox.target === 'full' ? 'full' : 'rest' : 'text';
                    let value = qbox[field];
                    if (field === 'text' && qbox.replaceOnKey && /^[0-9,]$/.test(key))
                        value = '';
                    qbox.replaceOnKey = false;
                    if (key === 'clear')
                        value = '0';
                    else if (key === 'back')
                        value = value.slice(0, -1);
                    else if (key === ',') {
                        if (!value.includes(','))
                            value = (value || '0') + ',';
                    }
                    else
                        value = value === '0' ? key : value + key;
                    qbox[field] = value.slice(0, 10);
                    drawAmount();
                    break;
                }
                case 'number-target':
                    qbox.target = el.dataset.target;
                    drawAmount();
                    break;
                case 'unit-switch': {
                    let n = null;
                    try {
                        n = qValue();
                    }
                    catch { }
                    qbox.unit = qbox.unit === 'ml' ? 'l' : 'ml';
                    qbox.text = n === null ? '' : String(qbox.unit === 'ml' ? M.round(n * 1000) : n).replace('.', ',');
                    qbox.replaceOnKey = true;
                    drawAmount();
                    break;
                }
                case 'pack-switch': {
                    if (qbox.mode === 'count') {
                        let n = null;
                        try {
                            n = qValue();
                        }
                        catch { }
                        if (!qbox.pack) {
                            qbox.full = n === null ? '' : String(Math.floor(n / p(qbox.pid).pack));
                            qbox.rest = n === null ? '' : String(M.round(n % p(qbox.pid).pack));
                        }
                        else {
                            qbox.unit = p(qbox.pid).unit;
                            qbox.text = n === null ? '' : String(n).replace('.', ',');
                        }
                    }
                    qbox.pack = !qbox.pack;
                    qbox.target = 'full';
                    drawAmount();
                    break;
                }
                case 'ask-reopen-count':
                    await confirmReopenCount(el.dataset.inventory, el.dataset.stock, el.dataset.countStamp);
                    break;
                case 'confirm-reopen-count': {
                    const row = S.inventory?.rows.find(line => line.stock === el.dataset.stock);
                    const next = M.reopenCount(S, el.dataset.inventory, el.dataset.stock, el.dataset.countStamp);
                    await put(next);
                    countDrafts.delete(draftKey(row));
                    invalidateCountPlace('place:' + row.place);
                    close();
                    render();
                    break;
                }
                case 'price-choice':
                    if (preiswahlNoetig()) {
                        qbox.imPreisEnthalten = el.dataset.choice === 'ja';
                        drawAmount();
                        $(`[data-act="price-choice"][data-choice="${qbox.imPreisEnthalten ? 'ja' : 'nein'}"]`)?.focus();
                    }
                    break;
                case 'commit-amount': {
                    if (preiswahlFehlt()) return;
                    const n = qValue(), box = { ...qbox };
                    if (box.mode === 'take') {
                        if (box.sourceStock && (r(p(box.pid).route.stock)?.id !== box.sourceStock || r(box.sourceStock)?.rev !== box.sourceRev || p(box.pid).route.to !== box.sourceTo))
                            throw Error(COPY.text0406);
                        await completeIssue(box.pid, n, box.key, box.imPreisEnthalten);
                    }
                    else if (box.mode === 'receive') {
                        const artikel = p(box.pid);
                        const event = await put(M.receipt(S, [{ product: box.pid, stock: artikel.route.stock, qty: n }], box.key));
                        notice = event ? { label: BUCHUNG.zugangGebucht(fmt(n), unit(artikel)), event } : null;
                        close();
                        render();
                    }
                    else if (box.mode === 'doc') {
                        await put(M.documentQuantity(S, documentId, box.line, n));
                        close();
                        render();
                    }
                    else {
                        const row = S.inventory.rows[box.idx];
                        await put(M.count(S, box.idx, n, 'exact', box.basisRev));
                        countDrafts.delete(draftKey(row));
                        if (row.count !== n)
                            invalidateCountPlace('place:' + row.place);
                        const nextIdx = row.count === null ? nextAtCountPlace(row.place) : -1;
                        close();
                        render();
                        if (nextIdx >= 0)
                            amount(S.inventory.rows[nextIdx].product, 'count', nextIdx);
                    }
                    break;
                }
                case 'route':
                    routeModal(id, el.dataset.family);
                    break;
                case 'save-route': {
                    const stock = $('#t-route-source').value, to = $('#t-route-target').value;
                    let next = M.route(S, id, stock, to);
                    if (el.dataset.family) {
                        for (const product of next.products.filter(x => x.family === el.dataset.family && x.id !== id))
                            next = M.route(next, product.id, product.route.stock, to);
                    }
                    await put(next);
                    scanContext = null;
                    activeRuns.clear();
                    const back = dialogReturn;
                    close();
                    render();
                    if (back?.settings) {
                        dialogReturn = null;
                        settingsModal(back.settings);
                    }
                    break;
                }
                case 'receive-doc': {
                    const d = S.documents.find(d => d.id === documentId);
                    await put(M.receipt(S, d.lines.map(l => ({ product: l.product, stock: l.stock, qty: l.qty })), 'receipt:' + d.id, d.id));
                    render();
                    break;
                }
                case 'resolve':
                    resolveDialog(el.dataset.line);
                    break;
                case 'resolve-pick':
                    await put(M.resolveLine(S, documentId, el.dataset.line, id));
                    close();
                    render();
                    break;
                case 'doc-qty': {
                    const l = S.documents.find(d => d.id === documentId).lines.find(l => l.id === el.dataset.line);
                    amount(l.product, 'doc');
                    qbox.text = String(l.qty).replace('.', ',');
                    qbox.line = l.id;
                    drawAmount();
                    break;
                }
                case 'start-count':
                    countView = el.dataset.scope || 'all';
                    await put(M.startCount(S, countView));
                    if (countView.startsWith('place:')) {
                        walk = { id: S.inventory?.id || null, done: new Set() };
                        countLanding = false;
                    }
                    render();
                    break;
                case 'count-row':
                    amount(S.inventory.rows[Number(el.dataset.index)].product, 'count', Number(el.dataset.index));
                    break;
                case 'count-one': {
                    if (!S.inventory)
                        await put(M.startCount(S, 'stock:' + p(id).route.stock));
                    else if (!S.inventory.rows.some(x => x.stock === p(id).route.stock)) {
                        await inventoryScopeDialog('stock:' + p(id).route.stock);
                        break;
                    }
                    mode = 'count';
                    render();
                    amount(id, 'count', S.inventory.rows.findIndex(x => x.stock === p(id).route.stock));
                    break;
                }
                case 'correct-count':
                    await put(M.startCount(S, 'stock:' + el.dataset.stock));
                    mode = 'count';
                    close();
                    render();
                    amount(S.inventory.rows[0].product, 'count', 0);
                    break;
                case 'pause-count':
                    scanContext = null;
                    activeRuns.clear();
                    mode = 'take';
                    render();
                    break;
                case 'refresh-count':
                    await put(M.refreshCount(S));
                    mode = 'count';
                    close();
                    render();
                    break;
                case 'close-count':
                    reportPanel = 'dashboard';
                    activeReport = S.inventory.id;
                    reportFilter = 'all';
                    mode = 'report';
                    render();
                    break;
                case 'confirm-count': {
                    if (!S.inventory || !session.capabilities.closeInventory) break;
                    const abgeschlosseneInventur = S.inventory.id;
                    const sourceImport = S.inventory.importId;
                    await put(M.closeCount(S));
                    activeReport = null;
                    if (returnToInbox || sourceImport) {
                        importId = sourceImport || importId;
                        mode = 'inbox';
                        returnToInbox = false;
                        render();
                        break;
                    }
                    mode = 'count';
                    countView = 'all';
                    countLanding = true;
                    walk = { id: null, done: new Set() };
                    render();
                    await inventurArchiv();
                    inventurArchivEintrag(abgeschlosseneInventur);
                    break;
                }
                case 'new':
                    newMaterial(el.dataset.family);
                    break;
                case 'new-next': {
                    const f = newForm;
                    f.name = $('#t-new-name')?.value || f.name;
                    f.variant = $('#t-new-variant').value.trim();
                    f.size = $('#t-new-size')?.value || '';
                    if (['belt', 'disc'].includes(f.family) && /^\d+$/.test(f.variant))
                        f.variant = 'P' + f.variant;
                    if (!f.name.trim() || !f.variant)
                        throw Error(COPY.text0407);
                    f.step = 2;
                    drawNew();
                    break;
                }
                case 'save-new': {
                    const f = newForm, result = M.createMaterial(S, { ...f, shape: f.family, pack: M.parseAmount($('#t-new-pack').value, f.unit), qty: $('#t-new-unknown').checked ? null : M.parseAmount($('#t-new-qty').value, f.unit), packageKind: $('#t-new-kind').value, place: $('#t-new-place').value, to: $('#t-new-target').value || null, photo });
                    await put(result.state);
                    mode = 'take';
                    dialogReturn = null;
                    group = p(result.id).group;
                    family = groupIsAbrasive(group) ? p(result.id).family : 'all';
                    close();
                    render();
                    if (result.existing) {
                        error = COPY.text0408;
                        render();
                    }
                    break;
                }
                case 'new-group':
                    newGroupDialog();
                    break;
                case 'save-group':
                    await put(M.addGroup(S, $('#t-group-name').value));
                    mode = 'take';
                    dialogReturn = null;
                    group = S.groups.at(-1).id;
                    close();
                    render();
                    break;
            }
        }
        catch (e) {
            fail(e);
        }
    });
    listen(root, 'focusin', e => {
        if (e.target.id === 't-amount') {
            e.target.select();
        }
    });
    listen(root, 'input', e => {
        if (e.target.id === 'v5-slider') {
            selectStop(Number(e.target.value));
            return;
        }
        if (e.target.id === 't-amount' && qbox) {
            qbox.text = e.target.value;
            if (qbox.mode === 'count') {
                countFooter();
                return;
            }
            const foot = $('.t-modalfoot button');
            try {
                const n = qValue();
                foot.disabled = n === 0 && qbox.mode !== 'count' || preiswahlFehlt();
                const rem = $('.t-remainder strong'), source = r(p(qbox.pid).route.stock);
                if (rem)
                    rem.textContent = (source?.qty === null ? '?' : fmt(M.round((source?.qty || 0) - n))) + ' ' + unit(p(qbox.pid));
                foot.textContent = qbox.mode === 'count' ? fmt(n) + ' ' + unit(p(qbox.pid)) + COPY.text0785 : qbox.mode === 'take' ? (qbox.unit === 'ml' ? fmt(n * 1000) + ' ml' : fmt(n) + ' ' + unit(p(qbox.pid))) + ' entnehmen' : qbox.mode === 'doc' ? COPY.text0263 : fmt(n) + ' ' + unit(p(qbox.pid)) + ' einbuchen';
            }
            catch {
                foot.disabled = true;
            }
        }
    });
    listen(root, 'change', async (e) => {
        try {
            if (e.target.id === 'v5-existing') {
                $('#v5-newmaster').hidden = !!e.target.value;
                return;
            }
            if (e.target.id === 'v5-group') {
                $('#v5-newgroup-field').hidden = e.target.value !== 'new';
                return;
            }
            if (e.target.id === 't-new-unknown') {
                $('#t-new-qty').disabled = e.target.checked;
                return;
            }
        }
        catch (err) {
            fail(err);
        }
    });
    function dashboardData() { return M.dashboard(reportState(), activeReport || S.archives.at(-1)?.id, actorId); }
    function dashboardScope(report) { return report.scope.startsWith('group:') ? g(report.scope.slice(6))?.name : report.scope.startsWith('stock:') ? report.rows[0]?.name : place(report.scope)?.name || COPY.text0900; }
    function dashboardTabs() { return COPY.text0901 + btn(COPY.text0902, 'dashboard-home', 'aria-pressed="' + (reportPanel === 'dashboard') + '"', reportPanel === 'dashboard' ? 'selected' : '') + btn(COPY.text0834, 'dashboard-list', 'aria-pressed="' + (reportPanel === 'list') + '"', reportPanel === 'list' ? 'selected' : '') + '</div>'; }
    function dashboardFilterLabel(filter) {
        const names = { all: COPY.text0834, counted: COPY.text0903, match: COPY.text0409, different: COPY.text0904, pending: COPY.text0410, unexplained: COPY.text0411, explained: COPY.text0412, less: COPY.text0413, more: COPY.text0414, first: COPY.text0415, estimate: COPY.text0905, open: COPY.text0416, conflict: COPY.text0417 };
        if (names[filter])
            return names[filter];
        if (filter.startsWith('group:'))
            return COPY.text0906 + (g(decodeURIComponent(filter.slice(6)))?.name || COPY.text0654);
        return COPY.text0907;
    }
    function deltaLabel(row) {
        if (row.delta === null)
            return '—';
        const ml = row.unit === 'l' && Math.abs(row.delta) > 0 && Math.abs(row.delta) < 1, n = ml ? M.round(row.delta * 1000) : row.delta;
        return (n > 0 ? '+' : '−') + fmt(Math.abs(n)) + ' ' + (ml ? 'ml' : esc(row.unit));
    }
    function materialCaption(row) { return [row.variant, row.size].filter(Boolean).join(' · '); }
    function workflowArt(row) { const item = M.product(reportState(), row.product || row.id); return item ? art(item) : ico('package'); }
    function reportView() {
        if (reportPanel === 'list')
            return '<div class="d10-listhead">' + dashboardTabs() + '</div>' + reportTableView();
        const d = dashboardData(), r = d.report;
        return COPY.text0418 + (r.active ? COPY.text0746 : COPY.text0747) + '</h2>' + (!r.active ? '<span class="v9-eyebrow">' + esc(timeLabel(r.closedAt)) + '</span>' : '') + '</div>' + dashboardTabs() + '</header>' + workflowCount(d) + '<div class="w11-workgrid">' + workflowDifferences(d) + workflowSupply(d) + '</div><footer class="d10-foot"><span>' + ico('clipboard-check') + (r.active ? COPY.text0419 : esc(personLabel(r.closedBy)) + ' · abgeschlossen') + '</span><div>' + (r.active ? (r.canClose ? btn(COPY.text0420, 'confirm-count', '', 't-primary') : btn(COPY.text0421, 'resume-inventory', '', 't-primary')) : btn(COPY.text0908, 'report-proof', 'data-report="' + esc(r.id) + '"')) + btn(COPY.text0909, 'mode', 'data-mode="take"') + '</div></footer></section>';
    }
    function workflowCount(d) {
        const r = d.report, done = d.counted === r.total && r.total > 0 && r.conflicts === 0, cells = [['match', r.match, 'stimmen', 'check', 'mint'], ['different', r.less + r.more, 'weichen ab', 'scale', 'amber']];
        if (d.first.length)
            cells.push(['first', d.first.length, 'erstmals erfasst', 'sparkles', 'lilac']);
        if (d.estimates.length)
            cells.push(['estimate', d.estimates.length, COPY.text0910, 'circle-help', 'slate']);
        if (r.open)
            cells.push(['open', r.open, COPY.text0911, 'scan-line', 'slate']);
        if (r.conflicts)
            cells.push(['conflict', r.conflicts, COPY.text0912, 'refresh-cw', 'amber']);
        return COPY.text0913 + btn('<span class="w11-stamp ' + (done ? 'complete' : '') + '">' + ico(done ? 'clipboard-check' : 'scan-line') + '</span><span><strong>' + d.counted + ' <small>/ ' + r.total + COPY.text0422, 'report-filter', 'data-filter="counted"', 'w11-countbutton') + '<span class="w11-scope">' + esc(dashboardScope(r)) + '</span></div><div class="w11-countstates">' + cells.map(([key, n, label, icon, tone]) => btn('<span class="w11-counticon ' + tone + '">' + ico(icon) + '</span><strong>' + n + '</strong><span>' + label + '</span>', 'report-filter', 'data-filter="' + esc(key) + '" aria-label="' + esc(n) + COPY.text0914 + label + '"', 'w11-countstat ' + tone)).join('') + '</div></section>';
    }
    function workflowDifferenceRow(row, r) { const max = Math.max(row.expected || 0, row.count || 0, 1); return btn('<span class="w11-rowtop"><span class="w11-art">' + workflowArt(row) + '</span><span class="w11-material"><strong>' + esc(row.name) + '</strong><small>' + esc(materialCaption(row)) + '</small></span><span class="w11-delta ' + row.status + '">' + deltaLabel(row) + COPY.text0915 + fmt(row.expected) + ' ' + esc(row.unit) + '</b><i><em style="--amount:' + row.expected / max * 100 + COPY.text0916 + fmt(row.count) + ' ' + esc(row.unit) + '</b><i><em style="--amount:' + row.count / max * 100 + '%"></em></i></span></span><span class="w11-rowfoot"><span>' + ico('map-pin') + esc(row.placeName) + '</span><span>' + esc(row.unexplained ? COPY.text0423 : row.noteLabel || COPY.text0917) + ico('chevron-right') + '</span></span>', 'report-detail', 'data-report="' + esc(r.id) + '" data-stock="' + esc(row.stock) + '" aria-label="' + esc(row.name + ' ' + materialCaption(row) + ': gebucht ' + fmt(row.expected) + ' ' + row.unit + COPY.text0918 + fmt(row.count) + ' ' + row.unit + COPY.text0424) + '"', 'w11-diffrow'); }
    function workflowDifferences(d) {
        const r = d.report, unresolved = d.review.find(x => x.unexplained), extras = [...(r.conflicts ? [[r.conflicts, COPY.text0425, 'conflict']] : []), ...(r.open ? [[r.open, COPY.text0919, 'open']] : []), ...(d.estimates.length ? [[d.estimates.length, COPY.text0426, 'estimate']] : []), ...(d.first.length ? [[d.first.length, 'erstmals erfasst', 'first']] : [])];
        return COPY.text0920 + d.review.length + COPY.text0921 + btn(COPY.text0427, 'report-filter', 'data-filter="different"', 'w11-subtle') + '</div><div class="w11-difference-list">' + d.review.slice(0, 3).map(row => workflowDifferenceRow(row, r)).join('') + (!d.review.length ? '<div class="w11-clear">' + ico('check-check') + COPY.text0428 + (r.open || r.conflicts || d.estimates.length ? COPY.text0429 : '') + '</div>' : '') + '</div>' + (d.review.length > 3 ? btn(COPY.text0922 + (d.review.length - 3) + COPY.text0923, 'report-filter', 'data-filter="different"', 'w11-more') : '') + (extras.length ? '<div class="w11-extras">' + extras.map(([n, label, filter]) => btn(ico(filter === 'first' ? 'sparkles' : filter === 'conflict' ? 'refresh-cw' : 'circle-help') + '<b>' + n + '</b> ' + label + (filter === 'first' && n === 1 ? '<span>' + esc(d.first[0].name) + ' · ' + fmt(d.first[0].count) + ' ' + esc(d.first[0].unit) + '</span>' : ''), 'report-filter', 'data-filter="' + esc(filter) + '"')).join('') + '</div>' : '') + '<div class="w11-cardfoot">' + (r.conflicts ? btn(COPY.text0430, 'report-filter', 'data-filter="conflict"', 't-primary') : unresolved ? btn(COPY.text0431, 'report-detail', 'data-report="' + esc(r.id) + '" data-stock="' + esc(unresolved.stock) + '"', 't-primary') : btn(COPY.text0432, 'dashboard-list', '', 't-soft')) + (r.values ? btn(ico('coins') + COPY.text0924, 'dashboard-values', '', 'w11-subtle') : '') + '</div></article>';
    }
    function supplyLabel(row) { return { empty: COPY.text0925, minimum: COPY.text0433, low: COPY.text0926, unknown: row.unknown ? COPY.text0301 : COPY.text0434, unset: COPY.text0435, good: COPY.text0651 }[row.level]; }
    function supplyAction(row) { return { count: COPY.text0354, minimum: COPY.text0436, target: COPY.text0436, need: COPY.text0437, delivery: COPY.text0438, material: COPY.text0439 }[row.action]; }
    function workflowSupplyRow(row) {
        const exact = !row.unknown && !row.estimated, meter = exact && row.min > 0 ? COPY.text0927 + fmt(row.known) + ' ' + esc(row.unit) + COPY.text0928 + fmt(row.min) + ' ' + esc(row.unit) + '"><i style="--amount:' + Math.min(100, row.known / (2 * row.min) * 100) + '%"></i><em></em></span>' : '';
        return btn('<span class="w11-rowtop"><span class="w11-art">' + workflowArt(row) + '</span><span class="w11-material"><strong>' + esc(row.name) + '</strong><small>' + esc(materialCaption(row)) + '</small></span><span class="w11-supplyqty">' + (row.unknown ? '?' : (row.estimated ? '≈ ' : '') + fmt(row.known)) + '<small>' + esc(row.unit) + '</small></span></span><span class="w11-stockmeta"><span>' + esc(supplyLabel(row)) + '</span><span>' + (row.min === null ? COPY.text0929 : COPY.text0930 + fmt(row.min) + ' ' + esc(row.unit)) + '</span></span>' + meter + '<span class="w11-rowfoot"><span>' + ico(row.incoming ? 'truck' : 'package') + (row.incoming ? fmt(row.incoming) + ' ' + esc(row.unit) + ' bestellt' : COPY.text0440) + '</span><span>' + supplyAction(row) + ico('chevron-right') + '</span></span>', 'dashboard-product', 'data-id="' + esc(row.id) + '"', 'w11-supplyrow ' + row.level);
    }
    function workflowSupply(d) {
        const low = d.stock.filter(x => x.status === 'low' || x.level === 'empty').length;
        return COPY.text0441 + (low ? low + ' knapp' : d.attention.length ? COPY.text0442 : COPY.text0443) + '</h3></div>' + btn(COPY.text0931 + d.stock.length, 'dashboard-stock', 'data-filter="all"', 'w11-subtle') + '</div><div class="w11-supply-list">' + d.attention.slice(0, 3).map(workflowSupplyRow).join('') + (!d.attention.length ? '<div class="w11-clear">' + ico('package-check') + COPY.text0444 : '') + '</div>' + (d.attention.length > 3 ? btn((d.attention.length - 3) + COPY.text0932, 'dashboard-stock', 'data-filter="attention"', 'w11-more') : '') + '<div class="w11-cardfoot"><span class="w11-footnote">' + ico('package-open') + COPY.text0445 + btn(ico('info'), 'workflow-help', COPY.text0446, 'w11-info') + '</div></article>';
    }
    function reportTableView() { const d = dashboardData(), r = d.report, rows = M.reportRows(r, reportFilter); return '<section class="v9-report w11-table"><div class="v9-reporthead"><div><span class="v9-eyebrow">' + (r.active ? COPY.text0447 : COPY.text0933 + timeLabel(r.closedAt)) + '</span><h2>' + esc(dashboardFilterLabel(reportFilter)) + '</h2><span>' + rows.length + COPY.text0934 + (r.active ? (r.canClose ? btn(COPY.text0420, 'confirm-count', '', 't-primary') : btn(COPY.text0421, 'resume-inventory', '', 't-primary')) : btn(COPY.text0908, 'report-proof', 'data-report="' + esc(r.id) + '"')) + '</div></div><div class="v9-metrics">' + metric(r.match, COPY.text0649, 'check', 'match', 'match') + metric(r.less + r.more, COPY.text0904, 'scale', 'warn', 'different') + metric(r.basis + r.open + r.conflicts, COPY.text0935, 'circle-help', 'neutral', 'pending') + metric(r.unexplained, COPY.text0448, 'search', 'neutral', 'unexplained') + '</div>' + (r.values ? COPY.text0936 + money(r.values.shortage) + '</strong><strong class="v9-plus">+' + money(r.values.surplus) + '</strong>' + (r.values.missing ? '<span>' + r.values.missing + ' unbewertet</span>' : '') + '</div>' : '') + COPY.text0937 + rows.map(row => reportRow(row, r)).join('') + (!rows.length ? '<div class="v9-empty">' + ico('check') + COPY.text0449 : '') + '</div></section>'; }
    function reportRow(row, report) { const label = M.firstRecorded(row) ? COPY.text0415 : { match: COPY.text0450, less: COPY.text0413, more: COPY.text0414, basis: COPY.text0938, open: COPY.text0451, conflict: COPY.text0452 }[row.status]; return '<button class="v9-comparisonrow ' + row.status + '" data-act="report-detail" data-report="' + esc(report.id) + '" data-stock="' + esc(row.stock) + '"><span class="v9-material">' + workflowArt(row) + '<span><strong>' + esc(row.name + ' · ' + materialCaption(row)) + '</strong><small>' + esc(row.placeName) + ' · ' + esc(personLabel(row.countedBy)) + COPY.text0939 + (row.expected === null ? '?' : (row.expectedQuality === 'estimate' ? '≈ ' : '') + fmt(row.expected)) + ' <small>' + esc(row.unit) + COPY.text0940 + (row.quality === 'estimate' ? '≈ ' : '') + fmt(row.count) + ' <small>' + esc(row.unit) + COPY.text0941 + deltaLabel(row) + '</strong><span class="v9-status">' + esc(label) + '<small>' + esc(row.noteLabel || (row.unexplained ? COPY.text0423 : '')) + '</small></span></button>'; }
    function dashboardStock(filter = 'all') { const d = dashboardData(), rows = filter === 'attention' ? d.attention : d.stock.filter(x => filter === 'all' || x.status === filter); dialogReturn = 'report'; modal(COPY.text0942, '<div class="d10-stocklist">' + rows.map(row => btn('<span><strong>' + esc(row.name + ' · ' + materialCaption(row)) + '</strong><small>' + esc(supplyLabel(row)) + (row.incoming ? ' · ' + fmt(row.incoming) + ' ' + esc(row.unit) + ' bestellt' : '') + '</small></span><b>' + (row.unknown ? '?' : (row.estimated ? '≈ ' : '') + fmt(row.known)) + ' <small>' + esc(row.unit) + '</small></b>', 'dashboard-product', 'data-id="' + esc(row.id) + '"')).join('') + (!rows.length ? COPY.text0453 : '') + '</div>', btn(COPY.text0943, 'dialog-back', '', 't-full')); }
    function dashboardProductV12(pid) {
        const state = reportState(), d = dashboardData(), item = M.product(state, pid), row = d.stock.find(r => r.id === pid);
        if (!item || !row)
            throw Error(COPY.text0454);
        const cues = { count: COPY.text0455, minimum: COPY.text0456, target: COPY.text0457, need: COPY.text0944, delivery: COPY.text0458, material: COPY.text0459 };
        dialogReturn = 'report';
        const orders = state.orders.flatMap(o => (o.lines || []).filter(l => l.product === pid && l.qty > (l.received || 0)).map(l => ({ id: o.id, open: M.round(l.qty - (l.received || 0)) })));
        modal(item.name + ' · ' + materialCaption(item), COPY.text0945 + (row.unknown ? '?' : (row.estimated ? '≈ ' : '') + fmt(row.known)) + '<small>' + esc(row.unit) + COPY.text0946 + fmt(row.min) + '<small>' + esc(row.unit) + COPY.text0947 + fmt(row.incoming) + '<small>' + esc(row.unit) + '</small></strong></div></div><div class="w11-nextstep"><span>' + ico(row.action === 'delivery' ? 'truck' : row.action === 'need' ? 'package-plus' : 'info') + esc(cues[row.action]) + '</span>' + (row.action === 'need' ? '<strong>' + fmt(row.need.qty) + ' ' + esc(row.unit) + '</strong><small>' + fmt(row.pack) + ' ' + esc(row.unit) + COPY.text0948 + fmt(row.target) + ' ' + esc(row.unit) + '</small>' : '') + '</div>' + (orders.length ? '<div class="v9-changes">' + orders.map(o => '<div><span>' + esc(o.id) + '</span><strong>' + fmt(o.open) + ' ' + esc(row.unit) + ' offen</strong></div>').join('') + '</div>' : '') + COPY.text0949 + M.reserves(state, pid).map(r => '<div><span>' + esc(state.places.find(x => x.id === r.place)?.name || COPY.text0460) + '</span><strong>' + (r.quality === 'estimate' ? '≈ ' : '') + fmt(r.qty) + ' ' + esc(row.unit) + '</strong></div>').join('') + COPY.text0461, btn(COPY.text0326, 'dashboard-open-material', 'data-id="' + esc(pid) + '"', 't-primary t-full') + btn(COPY.text0943, 'dialog-back', '', 't-full'));
    }
    function workflowHelp() { dialogReturn = 'report'; modal(COPY.text0950, COPY.text0462, btn(COPY.text0943, 'dialog-back', '', 't-full')); }
    function dashboardValues() {
        const d = dashboardData(), r = d.report;
        if (!r.values)
            throw Error(COPY.text0463);
        dialogReturn = 'report';
        modal(COPY.text0464, COPY.text0465 + money(r.values.shortage) + '</strong><strong class="v9-plus">+' + money(r.values.surplus) + '</strong></div><div class="d10-stocklist">' + r.rows.filter(row => ['less', 'more'].includes(row.status)).map(row => btn('<span><strong>' + esc(row.name + ' · ' + row.variant) + '</strong><small>' + fmt(row.delta) + ' ' + esc(row.unit) + '</small></span><b>' + (row.value === null ? COPY.text0951 : money(row.value)) + '</b>', 'report-detail', 'data-report="' + esc(r.id) + '" data-stock="' + esc(row.stock) + '"')).join('') + '</div><p class="t-small">' + (r.values.missing ? r.values.missing + COPY.text0466 : '') + COPY.text0467, btn(COPY.text0468, 'dialog-back', '', 't-full'));
    }
    let countInputMode = 'keys', orderContext = S.connection?.activeWork?.orderId || null;
    function actions(item) {
        if (!item.unit)
            return '<p class="t-small">' + COPY.einheitFehlt + '</p>';
        if (!session.capabilities.book)
            return '';
        const reserve = M.reserveTotal(S, item.id), source = r(item.route?.stock);
        if (mode === 'take' && source?.qty === 0 && source.quality === 'exact' && !reserve.unknown && !reserve.estimated) {
            const empty = reserve.known === 0;
            return '<div class="v6-actions c12-empty">' + btn(ico(empty ? 'shopping-cart' : 'move-right') + (empty ? COPY.text0952 : COPY.text0469), empty ? 'procure' : 'route', pidattrs(item), 't-primary t-full') + '<div class="v6-receipt" data-receipt="' + esc(item.id) + '" role="status" aria-live="polite">' + tapReceipt(item) + '</div></div>';
        }
        return actionsV11(item);
    }
    function countStops() {
        const scale = qbox.countScale || 1, base = qbox.unit === 'ml' ? [0, 50, 100, 250, 500, 750, 1000, 2000, 5000, 10000, 20000] : ['l', 'kg'].includes(qbox.unit) ? [0, .1, .25, .5, .75, 1, 2, 3, 4, 5, 7.5, 10, 15, 20, 25, 30, 40, 50] : [...Array(31).keys(), 40, 50, 60, 80, 100];
        const out = base.map(x => M.round(x * scale));
        if (qbox.text !== '') {
            const n = Number(qbox.text.replace(',', '.'));
            if (Number.isFinite(n) && n >= 0)
                out.push(n);
        }
        return [...new Set(out)].sort((a, b) => a - b);
    }
    function countValue(n, redraw = true) {
        qbox.text = String(n).replace('.', ',');
        qbox.replaceOnKey = false;
        rememberCountDraft();
        if (redraw)
            drawCount();
        else {
            const input = $('#t-amount');
            if (input)
                input.value = qbox.text;
            const val = $('#c12-wheel-value');
            if (val)
                val.textContent = fmt(n);
            countFooter();
        }
    }
    let wheelDelta = 0;
    listen(root, 'wheel', e => {
        if (!qbox || qbox.mode !== 'count' || !e.target.closest('.c12-wheel'))
            return;
        e.preventDefault();
        wheelDelta += e.deltaY;
        if (Math.abs(wheelDelta) >= 40) {
            bumpWheel(wheelDelta > 0 ? 1 : -1);
            wheelDelta = 0;
        }
    }, { passive: false });
    function refreshCountMinus() {
        const minus = $('[data-act="native-count-minus"]');
        if (!minus || qbox?.mode !== 'count')
            return;
        const item = p(qbox.pid);
        const u = item.unit === 'l' ? 'ml' : item.unit === 'kg' ? 'g' : item.unit === COPY.text0634 ? COPY.text0953 : unit(item);
        const handySchritt = minus.dataset.step ? Number(minus.dataset.step) : null;
        const step = handySchritt ?? (qbox.lastStep || (item.unit === 'l' ? 100 : item.unit === 'kg' ? 50 : 1));
        let available = 0;
        try {
            available = M.round(qValue() * (['ml', 'g'].includes(u) ? 1000 : 1));
        }
        catch { }
        if (handySchritt === null) minus.textContent = '−' + (available ? Math.min(step, available) : step) + ' ' + u;
        minus.disabled = available <= 0;
    }
    function countFooter() {
        rememberCountDraft();
        refreshCountMinus();
        const b = $('.t-modalfoot [data-act="commit-amount"]');
        if (!b)
            return;
        try {
            const n = qValue();
            b.disabled = false;
            if (b.closest('.inventur-handy')) b.querySelector('strong').textContent = countSaveLabel(n);
            else b.textContent = countSaveLabel(n);
        }
        catch {
            b.disabled = true;
            if (!b.closest('.inventur-handy')) b.textContent = COPY.text0470;
        }
    }
    function countSaveLabel() {
        const row = S.inventory.rows[qbox.idx];
        if (handyZaehlblatt()) return row.count === null ? INVENTUR.handy.merken : COPY.text0256;
        const next = row.count === null && S.inventory.rows.some(other => other.stock !== row.stock && other.place === row.place && other.count === null);
        return next ? COPY.text0954 : COPY.text0955;
    }
    function handyZaehlblatt() {
        return window.matchMedia('(max-width: 600px)').matches;
    }
    function drawHandyCount(row, item) {
        const text = INVENTUR.handy;
        const zeilen = S.inventory.rows.filter(zeile => zeile.place === row.place);
        const konflikte = M.countConflicts(S);
        const danach = zeilen.find(zeile => zeile.stock !== row.stock && zeile.count === null && !konflikte.includes(zeile.stock));
        const einheit = item.unit === 'l' ? text.liter : item.unit === COPY.text0633 ? COPY.text0751 : item.unit;
        const schritt = item.unit === 'l' ? 1000 : item.unit === 'kg' ? 100 : 1;
        const menge = qbox.text.trim();
        const soll = row.expected === null ? text.unbekannt : fmt(row.expected) + ' ' + einheit;
        const artikelMerkmale = [item.size, item.code].filter(Boolean).join(' · ');
        const nachName = danach ? p(danach.product)?.name : null;
        const wert = `<input id="t-amount" type="text" inputmode="${['kg', 'l'].includes(qbox.unit) ? 'decimal' : 'numeric'}"
          aria-label="${esc(text.menge)}" value="${esc(menge)}" placeholder="•••">`;
        const buchungen = btn(esc(text.buchungen) + ico('chevron-right'), 'inventur-buchungen',
            'aria-expanded="false" aria-controls="inventur-buchungen"', 'inventur-buchungen');
        const inhalt = `<div class="inventur-griff" aria-hidden="true"></div>
          <div class="inventur-kontext"><span>${esc(text.position(zeilen.indexOf(row) + 1, zeilen.length))}</span>
          <span>${ico('map-pin')}${esc(displayPlacePath(row.place))}</span></div>
          <div class="inventur-artikel">${art(item)}<div><h3>${esc(item.name)}</h3>
          ${item.variant ? '<strong>' + esc(item.variant) + '</strong>' : ''}
          ${artikelMerkmale ? '<small>' + esc(artikelMerkmale) + '</small>' : ''}</div></div>
          <div class="inventur-soll"><div><span>${esc(text.soll)}</span><strong>${esc(soll)}</strong></div>${buchungen}</div>
          <div id="inventur-buchungen" role="status" hidden></div>
          <div class="inventur-mengenkopf"><strong>${esc(row.count === null ? text.offen : text.gezaehlt)}</strong><span>${esc(einheit)}</span></div>
          <div class="inventur-regler c14-count-entry">${btn('−', 'native-count-minus', 'data-step="' + schritt + '" aria-label="' + esc(text.weniger) + '" disabled')}
          ${wert}${btn('+', 'native-count-add', 'data-step="' + schritt + '" aria-label="' + esc(text.mehr) + '"', 't-primary')}</div>
          <div class="inventur-schnell">${btn(esc(text.leer(einheit)), 'count-value', 'data-value="0"')}
          ${schritt === 1 ? btn('+ 10 ' + esc(einheit), 'native-count-add', 'data-step="10"') : ''}</div>`;
        const bestaetigung = '<strong>' + esc(countSaveLabel()) + '</strong>' +
            (nachName ? '<small>' + esc(text.danach(nachName)) + '</small>' : '');
        modal(COPY.text0741, inhalt, btn(bestaetigung, 'commit-amount', 'disabled', 't-primary t-full'));
        $('.t-dialog').classList.add('c12-count', 'inventur-handy');
        countFooter();
    }
    async function toggleInventurBuchungen(button) {
        const panel = $('#inventur-buchungen');
        const row = qbox?.mode === 'count' ? S.inventory?.rows[qbox.idx] : null;
        if (!row || !panel) return;
        panel.hidden = !panel.hidden;
        button.setAttribute('aria-expanded', String(!panel.hidden));
        if (panel.hidden || panel.dataset.geladen === 'ja') return;
        panel.textContent = INVENTUR.handy.buchungenLaden;
        const result = await port.external({kind: 'inventory.movements', artikelId: row.product, ortId: row.place})
            .catch(() => null);
        if (!panel.isConnected) return;
        if (result?.status !== 'done' || !Array.isArray(result.value)) {
            panel.textContent = result?.message ?? INVENTUR.handy.buchungenErneut;
            return;
        }
        panel.dataset.geladen = 'ja';
        panel.innerHTML = result.value.length ? '<ul>' + result.value.map(bewegung => {
            const menge = bewegung.menge === null ? INVENTUR.handy.unbekannt :
                fmt(bewegung.menge) + (bewegung.einheit ? ' ' + bewegung.einheit : '');
            const zeit = bewegung.zeit ? timeLabel(bewegung.zeit) : '';
            return '<li><strong>' + esc(menge) + '</strong><span>' + esc(zeit) + '</span></li>';
        }).join('') + '</ul>' : esc(INVENTUR.handy.buchungenLeer);
    }
    listen(root, 'change', e => {
        if (e.target.id !== 'c14-count-unit' || qbox?.mode !== 'count')
            return;
        const next = e.target.value;
        const input = $('#t-amount');
        let value = null;
        if (qbox.text.trim() !== '') {
            try {
                value = qValue();
            }
            catch (err) {
                e.target.value = qbox.unit;
                input.focus();
                fail(err);
                return;
            }
        }
        qbox.unit = next;
        input.inputMode = ['kg', 'l'].includes(next) ? 'decimal' : 'numeric';
        if (value !== null)
            countValue(['ml', 'g'].includes(next) ? M.round(value * 1000) : value, false);
        else
            countFooter();
    });
    function drawCount() {
        if (handyZaehlblatt() && !qbox.pack && countInputMode === 'keys') {
            drawHandyCount(S.inventory.rows[qbox.idx], p(qbox.pid));
            return;
        }
        if (qbox.pack || countInputMode !== 'keys') {
            drawAlternativeCount();
            const row = S.inventory.rows[qbox.idx], secondary = reopenCountButton(row) + countRemovalEntry(row);
            if (secondary)
                $('.t-modalbody .t-modalerror').insertAdjacentHTML('beforebegin', COPY.text0956 + secondary + '</div></details>');
            addArticleQrButton();
            return;
        }
        const item = p(qbox.pid), row = S.inventory.rows[qbox.idx];
        const units = item.unit === 'l' ? ['l', 'ml'] : item.unit === 'kg' ? ['kg', 'g'] : [item.unit];
        const unitLabel = item.unit === COPY.text0633 ? COPY.text0751 : item.unit;
        const unitField = units.length > 1
            ? COPY.text0957 + units.map(u => '<option value="' + esc(u) + '"' + (qbox.unit === u ? ' selected' : '') + '>' + u + '</option>').join('') + '</select>'
            : '<span>' + esc(unitLabel) + '</span>';
        const small = units.length > 1 ? units[1] : null;
        const configuredSteps = M.defaultSteps({ unit: small });
        const steps = configuredSteps.length ? configuredSteps : [1];
        const stepUnit = small || (item.unit === COPY.text0634 ? COPY.text0953 : unitLabel);
        const receiving = S.inventory.importId || S.connection.receivingDraft;
        let value = null;
        try {
            value = qValue();
        }
        catch { }
        const header = '<div class="c12-item">' + art(item) + '<div><strong>' + esc([item.name, item.variant].filter(Boolean).join(' · ')) +
            '</strong><span>' + esc(displayPlacePath(row.place)) + '</span></div></div>';
        const input = '<div class="c12-quantity c14-count-entry"><input id="t-amount" type="text" inputmode="' +
            (['kg', 'l'].includes(qbox.unit) ? 'decimal' : 'numeric') + COPY.text0958 +
            esc(qbox.text) + '" placeholder="–">' + unitField + '</div>';
        const countButtons = '<div class="c14-count-actions' + (small ? ' measured' : ' discrete') + '">' +
            steps.map(step => btn('+' + step + ' ' + esc(stepUnit), 'native-count-add', 'data-step="' + esc(step) + '"', 't-soft')).join('') +
            btn('−' + (qbox.lastStep || steps[0]) + ' ' + esc(stepUnit), 'native-count-minus', value > 0 ? '' : 'disabled') +
            btn(COPY.text0792, 'count-value', 'data-value="0"') + '</div>';
        const secondary = reopenCountButton(row) + countRemovalEntry(row);
        const options = '<details class="c14-count-options"><summary>' + (secondary ? COPY.text0959 : COPY.text0960) + '</summary><div class="c12-tools">' +
            btn(COPY.text0961, 'count-input', 'data-input="slider"') + btn(COPY.text0962, 'count-input', 'data-input="wheel"') +
            (!item.mixedPacks && item.pack > 0 ? btn(item.unit === COPY.text0633 || item.unit === COPY.text0634 ? COPY.text0471 : COPY.text0472, 'pack-switch') : '') +
            secondary + '</div></details>';
        modal(receiving ? COPY.text0473 : row.count !== null ? COPY.text0256 : COPY.text0963, (receiving ? COPY.text0474 : '') +
            header + input + countButtons + options, btn(ico('check') + (value === null ? COPY.text0470 : countSaveLabel(value)), 'commit-amount', value === null ? 'disabled' : '', 't-primary t-full'));
        $('.t-dialog').classList.add('c12-count');
        addArticleQrButton();
        refreshCountMinus();
    }
    function reopenCountButton(row) {
        return session.capabilities.count && row && row.count !== null
            ? btn(COPY.text0475, 'ask-reopen-count', 'data-inventory="' + esc(S.inventory.id) + '" data-stock="' + esc(row.stock) +
                '" data-count-stamp="' + esc(M.countEntryStamp(row)) + '"') : '';
    }
    function confirmReopenCount(inventoryId, stockId, stamp) {
        const row = S.inventory?.id === inventoryId ? S.inventory.rows.find(line => line.stock === stockId) : null;
        const allowed = session.capabilities.count && row && row.count !== null && M.countEntryStamp(row) === stamp;
        const item = row && p(row.product);
        const body = !allowed || !item ? COPY.text0476 : '<div class="c12-item">' + art(item) + '<div><strong>' + esc([displayLabel(item.name), item.variant].filter(Boolean).join(' · ')) +
            '</strong><span>' + esc(displayPlacePath(row.place)) + COPY.text0964 +
            esc(quantity(item, row.count)) + COPY.text0477;
        modal(COPY.text0478, body, btn(COPY.text0838, 'nav-back', '', 't-primary') +
            (allowed ? btn(COPY.text0479, 'confirm-reopen-count', 'data-inventory="' + esc(inventoryId) + '" data-stock="' + esc(stockId) +
                '" data-count-stamp="' + esc(stamp) + '"') : ''));
        $('.t-modalfoot [data-act="nav-back"]')?.focus({ preventScroll: true });
    }
    function addArticleQrButton() {
        const row = S.inventory?.rows[qbox.idx];
        const closeButton = $('.t-modalhead [data-act="close"]');
        if (!row || !closeButton)
            return;
        closeButton.insertAdjacentHTML('beforebegin', btn(ico('qr-code'), 'v14-qr-create', 'data-scope="' + esc('stock:' + row.stock) + COPY.text0480));
        icons();
    }
    function drawAlternativeCount() {
        const item = p(qbox.pid), row = S.inventory.rows[qbox.idx], u = qbox.unit === COPY.text0633 ? COPY.text0751 : qbox.unit;
        let n = null;
        try {
            n = qValue();
        }
        catch { }
        const stops = countStops(), value = qbox.text === '' ? null : Number(qbox.text.replace(',', '.')), idx = Math.max(0, stops.indexOf(value)), pack = qbox.pack, selected = pack ? 'keys' : countInputMode;
        const field = pack ? COPY.text0965 + esc(qbox.full) + '" placeholder="0"></label><span>× ' + fmt(item.pack) + ' ' + esc(item.unit) + COPY.text0966 + esc(item.unit) + '<input id="c12-rest" inputmode="decimal" value="' + esc(qbox.rest) + COPY.text0967 + (n === null ? '—' : fmt(n)) + ' ' + esc(item.unit) + '</b></div>' : '<label class="c12-quantity"><input id="t-amount" type="text" inputmode="' + (['l', 'kg'].includes(qbox.unit) ? 'decimal' : 'numeric') + '" value="' + esc(qbox.text) + COPY.text0481 + esc(u) + '" ' + (selected !== 'keys' ? 'readonly' : '') + '><span>' + esc(u) + '</span></label>';
        const controls = selected === 'slider' ? '<div class="c12-slider"><input id="c12-slider" type="range" min="0" max="' + (stops.length - 1) + '" value="' + esc(idx) + COPY.text0482 + (value === null ? COPY.text0483 : fmt(value) + ' ' + esc(u)) + '"><div><span>' + fmt(stops[0]) + '</span><span>' + fmt(stops.at(-1)) + ' ' + esc(u) + '</span></div></div>' : selected === 'wheel' ? COPY.text0968 + [Math.max(0, idx - 1), idx, Math.min(stops.length - 1, idx + 1)].map((i, k) => btn(fmt(stops[i]), 'count-value', 'data-value="' + esc(stops[i]) + '" aria-label="' + fmt(stops[i]) + ' ' + esc(u) + COPY.text0969, k === 1 ? 'selected' : '')).join('') + '</div>' : '<div class="c12-keyhint">' + ico('keyboard') + COPY.text0484;
        modal((S.inventory.importId || S.connection.receivingDraft) ? COPY.text0473 : row.count !== null ? COPY.text0256 : COPY.text0963, ((S.inventory.importId || S.connection.receivingDraft) ? COPY.text0474 : COPY.text0485) + (item.mixedPacks ? COPY.text0787 + item.packageSizes.map(fmt).join(' / ') + ' ' + esc(unit(item)) + COPY.text0486 : '') + '<div class="c12-item">' + art(item) + '<div><strong>' + esc(item.name + ' · ' + item.variant) + '</strong><span>' + esc(item.size || item.packageKind) + ' · ' + esc(row.placeName || displayPlacePath(row.place)) + '</span></div><span class="c12-progress">' + (qbox.idx + 1) + ' / ' + S.inventory.rows.length + COPY.text0970 + [['keys', 'keyboard', COPY.text0971], ['slider', 'sliders-horizontal', COPY.text0961], ['wheel', 'disc-3', COPY.text0962]].map(([key, icon, label]) => btn(ico(icon) + label, 'count-input', 'data-input="' + esc(key) + '" aria-pressed="' + (selected === key) + '"', selected === key ? 'selected' : '')).join('') + '</div>' + field + controls + '<div class="c12-tools">' + btn(COPY.text0792, 'count-value', 'data-value="0"') + (!item.mixedPacks ? btn(pack ? COPY.text0790 : COPY.text0791, 'pack-switch') : '') + (item.unit === 'l' && !pack ? btn(qbox.unit === 'ml' ? COPY.text0972 : COPY.text0973, 'unit-switch') : '') + (selected !== 'keys' ? btn(COPY.text0974, 'count-expand') : '') + '</div>', btn(ico('check') + (n === null ? COPY.text0784 : fmt(n) + ' ' + unit(item) + COPY.text0975), 'commit-amount', n === null ? 'disabled' : '', 't-primary t-full'));
        $('.t-dialog').classList.add('c12-count');
    }
    function bumpWheel(step) { const stops = countStops(), cur = qbox.text === '' ? null : Number(qbox.text.replace(',', '.')), i = Math.max(0, stops.indexOf(cur)); countValue(stops[Math.min(stops.length - 1, Math.max(0, i + step))]); }
    function businessSettings(pid) { const item = p(pid), config = M.policy(S, pid), canValue = actor().permissions.inventoryValues; dialogReturn = { settings: pid }; modal(COPY.text0976, '<div class="t-amountitem">' + art(item) + '<strong>' + esc(item.name + ' · ' + item.variant) + '</strong></div>' + (canValue ? COPY.text0977 + S.commercial.markup + COPY.text0487 + pid + COPY.text0488 + S.products.filter(x => x.id !== pid && x.unit === item.unit).map(x => '<option value="' + esc(x.id) + '" ' + (S.commercial.groups[pid] && S.commercial.groups[pid] === S.commercial.groups[x.id] ? 'selected' : '') + '>' + esc(x.name + ' · ' + x.variant + ' · ' + (x.size || '')) + '</option>').join('') + COPY.text0489 : '') + COPY.text0978 + (config.channel === 'email' ? 'selected' : '') + COPY.text0979 + (config.channel === 'api' ? 'selected' : '') + COPY.text0980 + esc(config.recipient) + COPY.text0490 + (config.priceCheck ? 'checked' : '') + COPY.text0491 + (canValue ? btn(COPY.text0492, 'price-history', pidattrs(item), 't-full') : '') + '', btn(COPY.text0981, 'business-save', pidattrs(item), 't-primary t-full')); }
    function priceHistory(pid) {
        if (!actor().permissions.inventoryValues)
            throw Error(COPY.text0162);
        const item = p(pid), basis = M.maxEK(S, pid);
        dialogReturn = { settings: pid };
        modal(COPY.text0982 + item.name, COPY.text0493 + (basis ? money(basis.netUnit) : COPY.text0861) + '<small>/ ' + esc(item.unit) + '</small></strong><span>' + esc(basis?.source || COPY.text0494) + '</span></div><div class="v9-changes">' + S.commercial.purchases.filter(x => x.product === pid).map(x => '<div><span>' + esc(x.source) + '<small>' + fmt(x.qty) + ' ' + esc(x.unit) + '</small></span><strong>' + money(x.netTotal) + ' netto</strong></div>').join('') + COPY.text0495 + esc(item.unit) + '<input id="c12-purchaseqty" inputmode="decimal" value="' + esc(item.pack) + COPY.text0983 + btn(COPY.text0496, 'purchase-add', pidattrs(item), 't-full') + '</details>', btn(COPY.text0743, 'business-settings', pidattrs(item), 't-full'));
    }
    function procurementDialogV12(pid) {
        const item = p(pid), d = M.procurement(S, pid), offers = S.commercial.offers.filter(o => o.product === pid), valid = offers.find(o => Date.parse(o.validUntil) > Date.parse(runtime.now()) && Number.isFinite(o.netUnit));
        dialogReturn = null;
        let action = d.state === 'count' ? btn(COPY.text0286, 'count-one', pidattrs(item), 't-primary t-full') : d.state === 'configure' ? btn(COPY.text0497, 'settings', pidattrs(item), 't-primary t-full') : (d.draft && !(d.draft.kind === 'quote' && valid)) ? btn(COPY.text0498, 'procurement-draft-view', 'data-draft="' + esc(d.draft.id) + '"', 't-primary t-full') : d.state === 'quote' ? (valid ? btn(COPY.text0499, 'procurement-draft', pidattrs(item) + ' data-kind="order" data-offer="' + esc(valid.id) + '"', 't-primary t-full') : btn(COPY.text0500, 'procurement-draft', pidattrs(item) + ' data-kind="quote"', 't-primary t-full')) : d.state === 'need' ? btn(COPY.text0501, 'procurement-draft', pidattrs(item) + ' data-kind="order"', 't-primary t-full') : '';
        modal(COPY.text0984 + item.name, COPY.text0945 + (d.reserve.unknown ? '?' : fmt(d.reserve.known)) + '<small>' + esc(item.unit) + COPY.text0947 + fmt(d.incoming) + '<small>' + esc(item.unit) + COPY.text0985 + fmt(d.need?.qty ?? null) + '<small>' + esc(item.unit) + '</small></strong></div></div><div class="c12-route">' + ico(d.config.channel === 'email' ? 'mail' : 'plug') + (d.config.channel === 'email' ? COPY.text0986 : COPY.text0987) + btn(COPY.text0761, 'business-settings', pidattrs(item)) + '</div>' + (d.state === 'ordered' ? '<div class="v9-context">' + ico('truck') + COPY.text0502 : '') + (d.config.priceCheck ? COPY.text0503 + offers.map(o => '<div><span>' + esc(o.source) + COPY.text0504 + timeLabel(o.validUntil) + '</small></span><b>' + (actor().permissions.inventoryValues && Number.isFinite(o.netUnit) ? money(o.netUnit) + ' / ' + esc(o.unit) : COPY.text0988) + '</b></div>').join('') + '</div>' : '') + '', action + btn(COPY.text0743, 'close', '', 't-full'));
    }
    function draftView(id) {
        const d = S.commercial.drafts.find(x => x.id === id);
        if (!d)
            throw Error(COPY.text0188);
        const item = p(d.product), offer = S.commercial.offers.find(o => o.id === d.offerId), subject = (d.kind === 'quote' ? COPY.text0989 : COPY.text0990) + ' · ' + item.name + ' ' + item.variant, body = COPY.text0991 + (d.kind === 'quote' ? COPY.text0505 : COPY.text0992) + fmt(d.qty) + ' ' + item.unit + ' ' + item.name + ' ' + item.variant + '.' + (offer ? COPY.text0993 + offer.source + '.' : '') + COPY.text0506;
        dialogReturn = null;
        modal(COPY.text0994 + (d.channel === 'email' ? COPY.text0986 : 'API'), '<div class="c12-draft"><span>' + esc(d.recipient || COPY.text0507) + '</span><strong>' + esc(subject) + '</strong><pre>' + esc(body) + COPY.text0508, btn(COPY.text0509, 'procure', pidattrs(item), 't-primary t-full') + btn((d.kind === 'quote' ? COPY.text0995 : COPY.text0990) + (session.mode === 'test' ? ' testen' : COPY.text0996), 'submit-order', 'data-draft="' + esc(d.id) + '"', 't-full') + btn(COPY.text0510, 'draft-discard', 'data-draft="' + esc(d.id) + '"', 't-full'));
    }
    function orderDialog() {
        if (!orderContext) {
            modal(COPY.text0352, '', btn(COPY.text0511, 'host-orders', '', 't-primary t-full'));
            return;
        }
        const data = M.orderSummary(S, orderContext, actorId);
        modal(orderContext + COPY.text0997, '<div class="v9-changes">' + data.rows.map(row => '<div><span>' + esc(p(row.product)?.name || row.product) + '<small>' + fmt(row.qty) + ' ' + esc(p(row.product)?.unit || '') + '</small></span></div>').join('') + '</div>', btn(COPY.text0171, 'work-return', '', 't-primary t-full'));
    }
    function costStatistics() {
        if (!actor().permissions.inventoryValues)
            throw Error(COPY.text0162);
        const reserve = M.reserveValuation(S, actorId), orders = [...new Set(S.events.filter(e => e.orderId).map(e => e.orderId))];
        modal(COPY.text0999, COPY.text0514 + money(reserve.knownTotal) + COPY.text0515 + reserve.unpriced + COPY.text0516 + orders.map(id => { const summary = M.orderSummary(S, id, actorId); return '<div><span>' + esc(id) + COPY.text1000 + (summary.values.unpriced ? ' · EK teilweise offen' : '') + '</small></span><strong>' + money(summary.values.contribution) + '</strong></div>'; }).join('') + COPY.text0517, btn(COPY.text0743, 'close', '', 't-full'));
    }
    function showCostProof(e) {
        if (!e.costing || !actor().permissions.inventoryValues)
            return '';
        const c = e.costing;
        return '<div class="c12-costproof"><strong>' + esc(e.orderId || COPY.text1001) + COPY.text1002 + (c.ek === null ? 'offen' : money(c.ek) + ' / ' + esc(c.unit)) + COPY.text1003 + fmt(c.markup) + ' %</span><b>' + (c.netSale === null ? COPY.text0951 : money(c.netSale) + ' netto kalkuliert') + '</b><small>' + esc(c.source || COPY.text0518) + COPY.text1004;
    }
    listen(root, 'input', e => {
        if (!qbox || qbox.mode !== 'count')
            return;
        if (e.target.id === 'c12-slider') {
            const stops = countStops();
            countValue(stops[Number(e.target.value)], false);
            e.target.setAttribute('aria-valuetext', qbox.text + ' ' + qbox.unit);
        }
        if (['c12-full', 'c12-rest'].includes(e.target.id)) {
            qbox[e.target.id === 'c12-full' ? 'full' : 'rest'] = e.target.value;
            countFooter();
            let n = null;
            try {
                n = qValue();
            }
            catch { }
            const total = $('.c12-packtotal b');
            if (total)
                total.textContent = (n === null ? '—' : fmt(n)) + ' ' + unit(p(qbox.pid));
        }
    });
    let wheelStart = null, wheelSuppressUntil = 0;
    listen(root, 'pointerdown', e => {
        if (e.target.closest('.c12-wheel'))
            wheelStart = e.clientY;
    });
    listen(root, 'pointercancel', () => { wheelStart = null; });
    listen(root, 'pointerup', e => {
        if (wheelStart !== null && qbox?.mode === 'count') {
            const delta = e.clientY - wheelStart;
            wheelStart = null;
            if (Math.abs(delta) > 18) {
                e.preventDefault();
                wheelSuppressUntil = Date.parse(runtime.now()) + 400;
                bumpWheel(delta < 0 ? 1 : -1);
            }
        }
    });
    listen(root, 'click', e => {
        if (Date.parse(runtime.now()) < wheelSuppressUntil && e.target.closest('.c12-wheel')) {
            e.preventDefault();
            e.stopImmediatePropagation();
        }
    }, true);
    listen(root, 'keydown', e => {
        if (qbox?.mode !== 'count')
            return;
        if (e.target.closest('.c12-wheel') && [COPY.text1005, COPY.text1006].includes(e.key)) {
            e.preventDefault();
            bumpWheel(e.key === COPY.text1005 ? 1 : -1);
        }
        else if (e.key === COPY.text1007 && ['t-amount', 'c12-full', 'c12-rest'].includes(e.target.id)) {
            e.preventDefault();
            $('.t-modalfoot [data-act="commit-amount"]')?.click();
        }
    });
    listen(root, 'click', async (e) => {
        const el = e.target.closest('button[data-act]');
        if (!el || el.disabled)
            return;
        const id = el.dataset.id;
        try {
            switch (el.dataset.act) {
                case 'native-count-add': {
                    if (qbox?.mode !== 'count')
                        break;
                    applyCountingStep(Number(el.dataset.step), false);
                    break;
                }
                case 'inventur-buchungen':
                    await toggleInventurBuchungen(el);
                    break;
                case 'native-count-minus': {
                    if (qbox?.mode !== 'count')
                        break;
                    const item = p(qbox.pid);
                    applyCountingStep(el.dataset.step ? Number(el.dataset.step) : (qbox.lastStep || (item.unit === 'l' ? 100 : item.unit === 'kg' ? 50 : 1)), true);
                    break;
                }
                case 'count-input': {
                    if (qbox.pack) {
                        let n = null;
                        try {
                            n = qValue();
                        }
                        catch { }
                        qbox.pack = false;
                        qbox.unit = p(qbox.pid).unit;
                        qbox.text = n === null ? '' : String(n).replace('.', ',');
                    }
                    countInputMode = el.dataset.input;
                    drawCount();
                    break;
                }
                case 'count-value':
                    if (qbox.pack) {
                        qbox.full = '0';
                        qbox.rest = '0';
                        drawCount();
                    }
                    else
                        countValue(Number(el.dataset.value));
                    break;
                case 'count-expand':
                    qbox.countScale = (qbox.countScale || 1) * 10;
                    drawCount();
                    break;
                case 'business-settings':
                    if ($('#v5-min'))
                        rememberSettings(id);
                    businessSettings(id);
                    break;
                case 'business-save': {
                    if ($('#c12-markup') && !$('#c12-markup').value.trim())
                        throw Error(COPY.text0519);
                    const peerField = $('#c12-peer'), peer = peerField ? peerField.value : undefined;
                    const originalPeer = S.products.find(x => x.id !== id && S.commercial.groups[id] && S.commercial.groups[x.id] === S.commercial.groups[id])?.id;
                    if (peerField && peer !== id && peer !== originalPeer && !$('#c12-equivalent')?.checked)
                        throw Error(COPY.text0520);
                    await put(M.config(S, id, { markup: $('#c12-markup') ? Number($('#c12-markup').value.replace(',', '.')) : S.commercial.markup, peer, channel: $('#c12-channel').value, recipient: $('#c12-recipient').value, priceCheck: $('#c12-pricecheck').checked }));
                    close();
                    settingsModal(id);
                    break;
                }
                case 'price-history':
                    priceHistory(id);
                    break;
                case 'purchase-add': {
                    if (!actor().permissions.inventoryValues)
                        throw Error(COPY.text0162);
                    const proof = $('#c12-proof').value.trim(), price = $('#c12-nettotal').value.trim();
                    if (price === '')
                        throw Error(COPY.text0521);
                    await put(M.purchase(S, { id: proof, source: proof, product: id, qty: M.parseAmount($('#c12-purchaseqty').value, p(id).unit), unit: p(id).unit, netTotal: Number(price.replace(',', '.')), currency: 'EUR', at: runtime.now(), confirmed: true }));
                    priceHistory(id);
                    break;
                }
                case 'procure':
                    procurementDialog(id);
                    break;
                case 'procurement-draft':
                    await put(M.draft(S, id, el.dataset.kind, el.dataset.offer || null));
                    draftView(S.commercial.drafts.find(d => d.product === id && d.status === 'draft').id);
                    break;
                case 'procurement-draft-view':
                    draftView(el.dataset.draft);
                    break;
                case 'draft-discard': {
                    const draft = S.commercial.drafts.find(d => d.id === el.dataset.draft);
                    await put(M.discardDraft(S, draft.id));
                    procurementDialog(draft.product);
                    break;
                }
                case 'order-open':
                    orderDialog();
                    break;
                case 'order-end':
                    await returnToWork();
                    break;
                case 'cost-statistics':
                    costStatistics();
                    break;
            }
        }
        catch (err) {
            fail(err);
        }
    });
    let cameraGeneration = 0;
    function stopCamera() {
        cameraGeneration++;
        deviceAbort?.abort();
        deviceAbort = null;
    }
    function scopeName(scope) {
        if (scope === 'all')
            return COPY.text1011;
        if (scope.startsWith('floor:'))
            return S.floors.find(f => f.id === scope.slice(6))?.name || COPY.text0666;
        if (scope.startsWith('place:'))
            return displayPlacePath(scope.slice(6));
        return g(scope.slice(6))?.name || place(scope)?.name || COPY.text0907;
    }
    function labelName(l) {
        if (l.kind === 'building')
            return COPY.text1015;
        if (l.kind === 'floor')
            return S.floors.find(x => x.id === l.target)?.name || COPY.text0666;
        if (l.kind === 'place')
            return displayPlacePath(l.target);
        if (l.kind === 'group')
            return g(l.target)?.name || COPY.text0667;
        const row = r(l.target), item = row && p(row.product);
        return item ? item.name + ' · ' + item.variant + ' · ' + displayPlacePath(row.place) : COPY.text0526;
    }
    function newLocationV13() { dialogReturn = null; modal(COPY.text0528, COPY.text1018 + S.floors.map(f => '<option value="' + esc(f.id) + '">' + esc(f.name) + '</option>').join('') + COPY.text0529 + S.places.filter(p => p.kind !== 'process').map(p => '<option value="' + esc(p.id) + '">' + esc(displayPlacePath(p.id)) + '</option>').join('') + COPY.text0530, btn(COPY.text0531, 'location-save', '', 't-primary t-full') + btn(COPY.text0743, 'locations', '', 't-full')); }
    const scopeAttribute = scope => 'data-scope="' + esc(scope) + '"';
    function addAtLocation(scope) {
        const level = scope === 'all' ? COPY.text0666 : scope.startsWith('floor:') ? COPY.text1019 : COPY.text1020;
        const hint = level === COPY.text0666 ? COPY.text1021 : level === COPY.text1019 ? COPY.text1022 : COPY.text0532;
        modal(level + COPY.text1023, scope === 'all' ? COPY.countFirstLocationFields : COPY.text1024 + hint + '"></label>', btn(scope === 'all' ? COPY.firstLocationButton : level + ' anlegen', 'v14-save-location', scopeAttribute(scope), 't-primary t-full'));
    }
    function articleChoices(term, scope) {
        const key = s => String(s || '').toLocaleLowerCase('de').trim();
        const parts = key(term).split(/\s+/).filter(Boolean);
        const found = S.products.filter(item => parts.every(word => key([item.name, item.variant, item.size, item.code].join(' ')).includes(word)));
        return '<div class="t-resolvegrid">' + found.map(item => btn('<strong>' + esc(item.name) + '</strong><span>' +
            esc([item.variant, item.size].filter(Boolean).join(' · ')) + '</span>', 'v14-use-article', scopeAttribute(scope) + ' data-id="' + esc(item.id) + '"')).join('') + '</div>';
    }
    function chooseArticleHere(scope) {
        modal(COPY.text0533, COPY.text0534 + scopeAttribute(scope) + COPY.text0535 + articleChoices('', scope) + '</div>', btn(ico('plus') + COPY.text0536, 'v14-new-article', scopeAttribute(scope), 't-full'));
    }
    function newArticleHere(scope, term = '') {
        const groupOptions = S.groups.map(g => '<option value="' + esc(g.id) + '">' + esc(g.name) + '</option>').join('');
        modal(COPY.text0537, COPY.text1025 + esc(term) + COPY.text1026 + COPY.text0538 + groupOptions + '</select></label>' + COPY.text0539 + COPY.text1027, btn(COPY.text0540, 'v14-save-article', scopeAttribute(scope), 't-primary t-full'));
    }
    async function locationLabel(scope) {
        qrIntent = mode === 'count' || mode === 'report' ? 'count' : 'take';
        const kind = scope === 'all' ? 'building' : scope.split(':')[0];
        const id = scope === 'all' ? 'all' : scope.slice(scope.indexOf(':') + 1);
        let label = S.labels.find(l => l.kind === kind && l.target === id);
        if (!label) {
            const result = M.ensureLabel(S, kind, id);
            await put(result.state);
            label = S.labels.find(l => l.id === result.label.id);
        }
        const title = labelName(label);
        modal(COPY.text1028, '<div class="v6-labelpreviews"><article class="v6-paperlabel">' + qrMarkup(label.code) +
            '<div><strong>' + esc(title) + '</strong></div>' + btn(ico('scan-line') + ' QR testen', 'test-qr', 'data-code="' + esc(label.code) + '"') + '</article></div>', btn(ico('printer') + COPY.text0541, 'v14-print-label', 'data-code="' + esc(label.code) + '"', 't-primary t-full'));
    }
    function printLocalLabel(code) {
        const label = S.labels.find(l => l.code === code);
        if (!label)
            throw Error(COPY.text0542);
        const paper = document.createElement('iframe');
        paper.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
        paper.title = COPY.text0543;
        const remove = () => paper.remove();
        paper.addEventListener('load', () => {
            const frame = paper.contentWindow;
            frame.addEventListener('afterprint', remove, { once: true });
            frame.focus();
            frame.print();
        }, { once: true });
        paper.srcdoc = COPY.text1029 +
            qrMarkup(code) + '<b>' + esc(labelName(label)) + '</b></html>';
        document.body.append(paper);
    }
    async function registerArticleHere(scope, data) {
        if (!scope.startsWith('place:'))
            throw Error(COPY.text0544);
        const locationId = scope.slice(6);
        const result = M.createMaterial(S, { ...data, place: locationId, inventoryPlace: true });
        await put(result.state);
        const row = S.stocks.find(r => r.place === locationId && r.product === result.id && r.state !== 'process');
        invalidateCountPlace(scope);
        await selectCountPlace(scope);
        const idx = S.inventory.rows.findIndex(r => r.stock === row.id);
        if (idx < 0)
            throw Error(COPY.text0021);
        await amount(row.product, 'count', idx);
    }
    listen(root, 'input', e => {
        if (e.target.id === 'v14-article-query')
            $('#v14-known-articles').innerHTML = articleChoices(e.target.value, e.target.dataset.scope);
    });
    listen(root, 'keydown', e => {
        if (e.key === COPY.text1007 && e.target.id === 'v14-location-name') {
            e.preventDefault();
            $('[data-act="v14-save-location"]').click();
        }
    });
    listen(root, 'click', async (e) => {
        const el = e.target.closest('button[data-act]');
        if (!el || el.disabled)
            return;
        const scope = el.dataset.scope || 'all';
        switch (el.dataset.act) {
            case 'v14-add-location':
                await addAtLocation(scope);
                break;
            case 'v14-save-location': {
                const name = $('#v14-location-name').value.trim().replace(/\s+/g, ' ');
                let dest;
                if (!name || name.length > 50)
                    throw Error(COPY.text0175);
                if (scope === 'all') {
                    const withFloor = M.addFloor(S, $('#v14-floor-name').value);
                    const floor = withFloor.floors.at(-1);
                    const next = M.addLocation(withFloor, name, floor.id, null);
                    dest = 'place:' + next.places.at(-1).id;
                    await put(next);
                }
                else {
                    const parent = scope.startsWith('place:') ? place(scope.slice(6)) : null;
                    const floor = parent ? parent.floor : scope.slice(6);
                    const next = M.addLocation(S, name, floor, parent?.id || null);
                    dest = 'place:' + next.places.at(-1).id;
                    await put(next);
                }
                invalidateCountPlace(scope);
                await selectCountPlace(dest);
                break;
            }
            case 'v14-add-article':
                await chooseArticleHere(scope);
                break;
            case 'v14-use-article':
                await registerArticleHere(scope, { productId: el.dataset.id });
                break;
            case 'v14-new-article':
                await newArticleHere(scope, $('#v14-article-query').value.trim());
                break;
            case 'v14-save-article': {
                const name = $('#v14-article-name').value.trim(), groupId = $('#v14-article-group').value;
                if (!name)
                    throw Error(COPY.text0092);
                if (!groupId)
                    throw Error(COPY.text0039);
                const unit = $('#v14-article-unit').value, representative = S.products.find(p => p.group === groupId && p.unit === unit);
                const shape = representative?.shape || (unit === 'l' ? 'can' : 'box');
                await registerArticleHere(scope, { name, variant: $('#v14-article-variant').value.trim() || COPY.text0662, size: $('#v14-article-size').value.trim(),
                    group: groupId, family: representative?.family || shape, shape, unit, pack: 1, packageKind: unit === COPY.text0633 ? COPY.text0893 : COPY.text1030, qty: null });
                break;
            }
            case 'v14-qr-create':
                await locationLabel(scope);
                break;
            case 'v14-print-label':
                printLocalLabel(el.dataset.code);
                break;
        }
    });
    function labelsDialog(pid = null) {
        labelsDialogV12(pid);
        if (!pid) {
            $('.t-modalfoot').insertAdjacentHTML('beforeend', btn(COPY.text0545, 'locations', '', 't-full'));
            icons();
        }
    }
    function printResult() {
        const job = S.printJobs.find(j => j.id === printJobId);
        if (!job)
            return;
        if (job.labels.every(id => ['stock', 'group'].includes(S.labels.find(l => l.id === id)?.kind))) {
            printResultV12();
            return;
        }
        const done = job.status === 'printed';
        modal(done ? COPY.text0318 : COPY.text1103, '<div class="v6-labelpreviews">' + job.labels.map(id => { const l = S.labels.find(x => x.id === id); return '<article class="v6-paperlabel">' + qrMarkup(l.code) + '<div><small>' + esc(l.kind === 'floor' ? COPY.text1105 : COPY.text1106) + '</small><strong>' + esc(labelName(l)) + '</strong></div>' + btn(COPY.text1104, 'test-qr', 'data-code="' + esc(l.code) + '"') + '</article>'; }).join('') + '</div>', done ? btn(COPY.text0743, 'locations', '', 't-full') : btn(COPY.text0324, 'connect-printer', '', 't-primary t-full'));
    }
    function scanDialog() { qrIntent = mode === 'count' || mode === 'report' ? 'count' : 'take'; dialogReturn = null; modal(COPY.text1102, '<div id="c13-camera"><div class="v6-scanframe">' + ico('scan-line') + '<strong>' + (qrIntent === 'count' ? COPY.text0546 : COPY.text0326) + '</strong></div></div>' + btn(ico('camera') + COPY.text0547, 'camera-start', '', 't-primary t-full') + COPY.text0548 + btn(COPY.text0330, 'scan-code', '', 't-full') + (S.labels.length ? COPY.text0549 + S.labels.map(l => btn(ico('qr-code') + '<span>' + esc(labelName(l)) + '</span>', 'test-qr', 'data-code="' + esc(l.code) + '"')).join('') + '</div></details>' : ''), btn(COPY.text0550, 'labels', '', 't-full') + btn(COPY.text0743, 'close', '', 't-full')); }
    async function startCamera() {
        stopCamera();
        const generation = cameraGeneration, capture = $('#c13-camera');
        const live = () => !destroyed && cameraGeneration === generation && capture?.isConnected && $('.t-dialog').open;
        async function scan() {
            try {
                const result = await callExternal({ kind: 'qr.scan' });
                if (live() && typeof result.value === 'string')
                    await openQr(result.value);
            }
            catch (error) {
                if (!live())
                    return;
                capture.replaceChildren();
                $('.c13-cameraerror').textContent = error.message;
                $('#v6-scan-code')?.focus();
            }
        }
        void scan();
    }
    function orderBanner() {
        if (!orderContext)
            return '';
        const ctx = S.connection.activeWork, pending = S.connection.workLinks.filter(l => l.orderId === orderContext && l.status !== 'acknowledged').length;
        return '<div class="c13-workbridge"><div class="c12-orderbanner"><span>' + ico('link') + '<strong>' + esc(orderContext) + COPY.text0998 + btn(ico('arrow-left') + ' ' + esc(ctx?.returnLabel || COPY.text0171), 'work-return') + btn(COPY.text0847, 'order-open') + '</div>' + (pending ? '<div class="c13-context"><span data-work-status>' + pending + COPY.text0553 + btn(COPY.text0554, 'work-retry') + '</div>' : '') + '</div>';
    }
    function syncWorkBanner() {
        const current = $('.c13-workbridge');
        if (current) {
            current.outerHTML = orderBanner();
            icons();
        }
    }
    async function returnToWork() {
        const ctx = S.connection.activeWork;
        if (!ctx)
            return;
        await callExternal({ kind: 'work.return', context: ctx });
        S.connection.activeWork = null;
        orderContext = null;
        close();
        render();
    }
    async function flushWorkLinks() {
        if (orderContext)
            await callExternal({ kind: 'work.retry', orderId: orderContext });
    }
    function purchaseInbox() { const count = S.orders.filter(o => o.lines.some(l => l.received < l.qty)).length; return count ? '<div class="c13-inbox"><span>' + count + COPY.text1031 + btn(COPY.text0770, 'purchases') + '</div>' : ''; }
    function procurementDialog(pid) {
        procurementDialogV12(pid);
        if (M.procurement(S, pid).state === 'ordered') {
            $('.t-modalfoot').insertAdjacentHTML('afterbegin', btn(COPY.text0555, 'purchases', '', 't-primary t-full'));
            icons();
        }
    }
    function dashboardProduct(pid) {
        dashboardProductV12(pid);
        const d = M.procurement(S, pid);
        if (['need', 'quote', 'ordered'].includes(d.state)) {
            $('.t-modalfoot').insertAdjacentHTML('afterbegin', btn(d.state === 'ordered' ? COPY.text0556 : COPY.text1032, d.state === 'ordered' ? 'purchases' : 'procure', 'data-id="' + esc(pid) + '"', 't-full'));
            icons();
        }
    }
    function purchases() { dialogReturn = null; const orders = S.orders; modal(COPY.text1033, '<div class="c13-locations">' + orders.map(o => { const pr = M.orderProgress(S, o.id), item = p(o.lines[0].product); return '<div class="c13-location"><span>' + esc(item.name + ' · ' + item.variant) + '<small>' + fmt(pr.remaining) + ' ' + esc(item.unit) + ' offen · ' + (o.channel === 'api' ? 'API' : COPY.text0986) + '</small></span>' + btn(COPY.text0897, 'purchase-detail', 'data-order="' + esc(o.id) + '"') + '</div>'; }).join('') + '</div>' + (!orders.length ? COPY.text1034 + btn(COPY.text0557, 'mode', 'data-mode="take"') + '</div>' : '') + '', btn(COPY.text0743, 'close', '', 't-full')); }
    function purchaseDetail(id) { const { order, receipts, invoices, remaining } = M.orderProgress(S, id), item = p(order.lines[0].product); dialogReturn = null; modal(item.name + COPY.text1035, '<div class="c13-steps"><span class="done">' + (session.mode === 'test' ? COPY.text0558 : COPY.text1036) + '</span><span class="' + (!remaining ? 'done' : '') + '">' + fmt(order.lines[0].received) + ' / ' + fmt(order.lines[0].qty) + ' ' + esc(item.unit) + ' da</span><span class="' + (invoices.length ? 'done' : '') + '">' + (invoices.length ? COPY.text0559 : COPY.text0560) + '</span></div><div class="v9-changes">' + receipts.map(r => '<div><span>' + esc(r.documentId) + '</span><strong>' + fmt(r.qty) + ' ' + esc(item.unit) + '</strong></div>').join('') + '</div>' + (invoices.reduce((sum, r) => sum + r.qty, 0) > order.lines[0].received ? COPY.text0561 : '') + '', (remaining > 0 ? btn(COPY.text0562, 'delivery-form', 'data-order="' + esc(id) + '"', 't-primary t-full') : '') + (actor().permissions.inventoryValues ? btn(COPY.text0563, 'invoice-form', 'data-order="' + esc(id) + '"', 't-full') : '') + btn(COPY.text0564, 'purchases', '', 't-full')); }
    function deliveryForm(id) {
        const progress = M.orderProgress(S, id), item = p(progress.order.lines[0].product), source = r(progress.order.lines[0].stock || item.route.stock), check = source?.qty === null || source?.quality !== 'exact', draft = S.connection.receivingDraft?.orderId === id ? S.connection.receivingDraft : null;
        modal(COPY.text0565, COPY.text1037 + esc(draft?.documentId || '') + COPY.text1038 + esc(item.unit) + '<input id="c13-delivered" inputmode="decimal" value="' + esc(draft?.text || String(progress.remaining).replace('.', ',')) + '"></label><label class="t-check"><input type="checkbox" id="c13-arrived" ' + (draft?.arrived ? 'checked' : '') + COPY.text0566 + (check ? COPY.text0567 : '') + '', check ? btn(COPY.text0298, 'delivery-count', 'data-order="' + esc(id) + '"', 't-primary t-full') + btn(COPY.text0743, 'purchase-detail', 'data-order="' + esc(id) + '"', 't-full') : btn(COPY.text0568, 'delivery-book', 'data-order="' + esc(id) + '"', 't-primary t-full') + btn(COPY.text0743, 'purchase-detail', 'data-order="' + esc(id) + '"', 't-full'));
    }
    function invoiceForm(id) { const { order, invoices } = M.orderProgress(S, id), item = p(order.lines[0].product), remaining = M.round(order.lines[0].qty - invoices.reduce((s, r) => s + r.qty, 0)); modal(COPY.text0569, COPY.text1039 + '' + COPY.text1040 + esc(item.unit) + '<input id="c13-invoiceqty" inputmode="decimal" value="' + esc(remaining) + COPY.text1041, btn(COPY.text0570, 'invoice-book', 'data-order="' + esc(id) + '"', 't-primary t-full') + btn(COPY.text0743, 'purchase-detail', 'data-order="' + esc(id) + '"', 't-full')); }
    listen(root, 'change', e => {
        if (e.target.id === 'c13-parent' && e.target.value)
            $('#c13-floor').value = place(e.target.value).floor;
    });
    listen(root, 'keydown', async (e) => {
        if (e.key === COPY.text1007 && e.target.id === 'v6-scan-code') {
            e.preventDefault();
            try {
                await openQr(e.target.value);
            }
            catch (err) {
                fail(err);
            }
        }
    });
    listen(root, 'click', async (e) => {
        const el = e.target.closest('button[data-act]');
        if (!el || el.disabled)
            return;
        try {
            switch (el.dataset.act) {
                case 'inventory-scope':
                    await inventoryScopeDialog();
                    break;
                case 'inventory-extend':
                    await selectCountPlace(el.dataset.scope || 'all');
                    break;
                case 'locations':
                    locations();
                    break;
                case 'location-new':
                    newLocation();
                    break;
                case 'location-save': {
                    const floor = $('#c13-floor').value, parent = $('#c13-parent').value || null;
                    await put(M.addLocation(S, $('#c13-place-name').value, floor, parent));
                    navCurrent = null;
                    locations(parent ? 'place:' + parent : 'floor:' + floor);
                    break;
                }
                case 'location-label': {
                    qrIntent = mode === 'count' ? 'count' : 'take';
                    const key = M.id('print');
                    await put(M.print(S, [{ kind: el.dataset.kind, target: el.dataset.target }], key));
                    printJobId = S.printJobs.find(j => j.key === key).id;
                    printResult();
                    break;
                }
                case 'location-count-legacy': {
                    const scope = el.dataset.scope;
                    if (S.inventory && !M.countable(S, scope).every(r => S.inventory.rows.some(x => x.stock === r.id))) {
                        await inventoryScopeDialog(scope);
                        break;
                    }
                    if (!S.inventory)
                        await put(M.startCount(S, scope));
                    mode = 'count';
                    close();
                    render();
                    break;
                }
                case 'stock-open': {
                    const row = r(el.dataset.stock), label = M.ensureLabel(S, 'stock', row.id);
                    await put(label.state);
                    if (row.state !== 'reserve' && !orderContext)
                        qrIntent = 'count';
                    await openQr(label.label.code);
                    break;
                }
                case 'camera-start':
                    await startCamera();
                    break;
                case 'work-return':
                    await returnToWork();
                    break;
                case 'work-retry':
                    await flushWorkLinks(true);
                    break;
                case 'purchases':
                    purchases();
                    break;
                case 'submit-order': {
                    await callExternal({ kind: 'purchase.submit', draftId: el.dataset.draft, requestId: el.dataset.draft });
                    const order = S.orders.find(o => o.draftId === el.dataset.draft);
                    if (order)
                        purchaseDetail(order.id);
                    else
                        procurementDialog(S.commercial.drafts.find(d => d.id === el.dataset.draft).product);
                    break;
                }
                case 'purchase-detail':
                    purchaseDetail(el.dataset.order);
                    break;
                case 'delivery-form':
                    deliveryForm(el.dataset.order);
                    break;
                case 'delivery-count': {
                    const order = S.orders.find(o => o.id === el.dataset.order), stock = order.lines[0].stock || p(order.lines[0].product).route.stock;
                    let next = M.copy(S);
                    next.connection.receivingDraft = { orderId: order.id, documentId: $('#c13-doc').value.trim(), text: $('#c13-delivered').value, arrived: $('#c13-arrived').checked };
                    if (!next.inventory)
                        next = M.startCount(next, 'stock:' + stock);
                    else if (!next.inventory.rows.some(row => row.stock === stock))
                        next = M.extendInventory(next, 'stock:' + stock);
                    await put(next);
                    mode = 'count';
                    close();
                    render();
                    amount(order.lines[0].product, 'count', S.inventory.rows.findIndex(row => row.stock === stock));
                    break;
                }
                case 'confirm-count': {
                    const draft = S.connection.receivingDraft;
                    if (draft && !S.inventory)
                        deliveryForm(draft.orderId);
                    break;
                }
                case 'delivery-book': {
                    const order = S.orders.find(o => o.id === el.dataset.order), item = p(order.lines[0].product), next = M.receiveOrder(S, order.id, $('#c13-doc').value.trim(), M.parseAmount($('#c13-delivered').value, item.unit), $('#c13-arrived').checked);
                    next.connection.receivingDraft = null;
                    await put(next);
                    close();
                    render();
                    purchaseDetail(order.id);
                    break;
                }
                case 'invoice-form':
                    if (!actor().permissions.inventoryValues)
                        throw Error(COPY.text0162);
                    invoiceForm(el.dataset.order);
                    break;
                case 'invoice-book': {
                    if (!actor().permissions.inventoryValues)
                        throw Error(COPY.text0162);
                    const order = S.orders.find(o => o.id === el.dataset.order), item = p(order.lines[0].product), text = $('#c13-invoicecost').value.trim();
                    if (!text)
                        throw Error(COPY.text0521);
                    await put(M.invoiceOrder(S, order.id, $('#c13-invoice').value.trim(), M.parseAmount($('#c13-invoiceqty').value, item.unit), Number(text.replace(',', '.'))));
                    purchaseDetail(order.id);
                    break;
                }
            }
        }
        catch (err) {
            fail(err);
        }
    });
    let countView = 'all';
    function simpleScopeName(scope) {
        if (scope === 'all')
            return COPY.text1042;
        if (scope.startsWith('selection:'))
            return COPY.text1043;
        if (scope.startsWith('stock:')) {
            const row = r(scope.slice(6));
            return row ? displayPlacePath(row.place) : COPY.text0664;
        }
        return scopeName(scope);
    }
    function scopeProgress(scope) { const rows = M.countable(S, scope), ids = new Set(rows.map(r => r.id)), inv = S.inventory, conflicts = inv ? M.countConflicts(S) : []; return { total: rows.length, done: inv ? inv.rows.filter(r => ids.has(r.stock) && r.count !== null && !conflicts.includes(r.stock)).length : 0 }; }
    function placeTile(scope, title, icon = 'map-pin') { const n = scopeProgress(scope), closed = countPlaceDone(scope); return btn('<span class="c14-placeicon">' + ico(icon) + '</span><strong>' + esc(countPlaceName(scope) || title) + '</strong><span>' + (closed ? COPY.text1044 : S.inventory ? n.done + ' / ' + n.total + COPY.text0854 : n.total + COPY.text0860) + '</span>' + ico('chevron-right'), 'choose-place', 'data-scope="' + esc(scope) + '"', 'c14-place' + (closed || n.total && n.done === n.total ? ' complete' : '')); }
    // Only the current location and the explicitly checked rooms belong to navigation.
    // Quantities, conflicts and the closing protocol come from the original inventory.
    const countNavKey = 'lager-zaehlweg';
    let walk = null, countLanding = false;
    function walkIsCurrent() { return !!walk && walk.id === (S.inventory?.id || null); }
    function roomNodes(scope) {
        if (scope === 'all')
            return S.floors.map(f => 'floor:' + f.id);
        const [type, id] = scope.split(':');
        return S.places.filter(pl => pl.kind !== 'process' && (type === 'floor' ? pl.floor === id && !pl.parent : pl.parent === id)).map(pl => 'place:' + pl.id);
    }
    function parentOfCount(scope) {
        if (!scope.startsWith('place:'))
            return 'all';
        const pl = place(scope.slice(6));
        if (pl?.parent && place(pl.parent))
            return 'place:' + pl.parent;
        return pl && S.floors.some(f => f.id === pl.floor) ? 'floor:' + pl.floor : 'all';
    }
    function placeName(node) {
        const name = String(node?.name || '');
        return node?.is_test ? name.replace(/^TEST\s+/u, '') : name;
    }
    function countPlaceName(scope) {
        if (scope === 'all')
            return COPY.text1015;
        const id = scope.slice(6);
        return scope.startsWith('floor:') ? placeName(S.floors.find(f => f.id === id)) || COPY.text0666
            : placeName(place(id)) || COPY.text0665;
    }
    function placeAncestry(scope) {
        const crumbs = [], seen = new Set();
        while (scope && scope !== 'all' && !seen.has(scope)) {
            seen.add(scope);
            crumbs.unshift(scope);
            scope = parentOfCount(scope);
        }
        return crumbs;
    }
    function displayPlacePath(id) {
        return id && place(id) ? placeAncestry('place:' + id).map(countPlaceName).join(' · ') : COPY.text0571;
    }
    function articleLocations(pid) {
        const item = p(pid);
        if (!item)
            throw Error(COPY.text0572);
        const byPlace = new Map();
        for (const row of M.countable(S, 'product:' + pid)) {
            if (!byPlace.has(row.place))
                byPlace.set(row.place, []);
            byPlace.get(row.place).push(row);
        }
        const stockLine = row => {
            const amount = row.qty == null ? COPY.text0151 : [fmt(row.qty), unit(item)].filter(Boolean).join(' ');
            const state = row.state === 'in_use' ? COPY.text1045 : COPY.text0754;
            const quality = row.quality === 'estimate' && row.qty != null ? COPY.text1046 :
                row.quality === 'unconfirmed' && row.qty != null ? '<small>' + COPY.text0151 + '</small> ' : '';
            return '<div class="material-location-qty" data-stock="' + esc(row.id) + '">' +
                '<span>' + state + '</span><strong>' + quality + esc(amount) + '</strong></div>';
        };
        const locations = [...byPlace].map(([id, rows]) => '<li data-place="' + esc(id || '') + '"><h3>' +
            ico('map-pin') + '<span>' + esc(displayPlacePath(id)) + '</span></h3>' +
            rows.map(stockLine).join('') + '</li>').join('');
        const title = [displayLabel(item.name), item.variant, item.size].filter(Boolean).join(' · ');
        modal(COPY.text1047, '<div class="material-locations"><p class="material-location-identity">' + esc(title) + '</p>' +
            (locations ? '<ul>' + locations + '</ul>' : COPY.text0573) + '</div>');
    }
    function placeHeading(scope, progress = '', allowLinks = true) {
        const crumbs = placeAncestry(scope);
        const parents = crumbs.slice(0, -1).map(key => {
            const label = esc(countPlaceName(key));
            const part = allowLinks ? btn(label, 'choose-place', 'data-scope="' + esc(key) + '" aria-label="' + esc(label) + COPY.text1048, 'v15-ancestor') : '<span>' + label + '</span>';
            return part + ico('chevron-right');
        }).join('');
        return '<div class="v15-where"><span class="v15-place-pin" aria-hidden="true">' + ico('map-pin') + '</span>'
            + COPY.text1049 + parents
            + '<h2 class="v15-current-place">' + esc(countPlaceName(scope)) + '</h2></div>'
            + (progress ? '<div class="v15-local-progress">' + progress + '</div>' : '') + '</div></div>';
    }
    function placeKind(scope) { return scope.startsWith('floor:') ? COPY.text0666 : place(scope.slice(6))?.parent ? COPY.text1020 : COPY.text1019; }
    function currentCountScope() {
        const picker = $('.t-dialog[open] .c14-placegrid[data-place-intent="count"]');
        return picker?.dataset.placeScope || (countView.startsWith('place:') || countView.startsWith('floor:') ? countView : 'all');
    }
    function nextAtCountPlace(physical) {
        const pl = typeof physical === 'number' ? S.inventory?.rows[physical]?.place : physical;
        const conflicts = S.inventory ? M.countConflicts(S) : [];
        return S.inventory?.rows.findIndex(row => row.place === pl && row.count === null && !conflicts.includes(row.stock)) ?? -1;
    }
    function invalidateCountPlace(scope) {
        if (!walkIsCurrent())
            return;
        for (;;) {
            walk.done.delete(scope);
            if (scope === 'all')
                break;
            scope = parentOfCount(scope);
        }
    }
    function countPlaceReady(scope) {
        const conflicts = S.inventory ? M.countConflicts(S) : [];
        const direct = scope.startsWith('place:') ? M.countable(S, scope).filter(row => row.place === scope.slice(6)) : [];
        return direct.every(row => S.inventory?.rows.some(cr => cr.stock === row.id && cr.count !== null && !conflicts.includes(cr.stock))) &&
            roomNodes(scope).every(countPlaceDone);
    }
    function countPlaceDone(scope) { return walkIsCurrent() && walk.done.has(scope) && countPlaceReady(scope); }
    function nextAfterPlace(scope) {
        const parent = parentOfCount(scope), siblings = roomNodes(parent), i = siblings.indexOf(scope);
        return [...siblings.slice(i + 1), ...siblings.slice(0, i)].find(key => key !== scope && !countPlaceDone(key)) || parent;
    }
    function newTile(scope, action, label) {
        return btn('<span class="c14-placeicon">' + ico('plus') + '</span>', action, 'data-scope="' + esc(scope) + '" aria-label="' + esc(label) + '" title="' + esc(label) + '"', 'c14-place c14-add');
    }
    function finishPlaceControl(scope) {
        if (!walkIsCurrent() || !countPlaceReady(scope))
            return '';
        if (scope === 'all')
            return S.inventory ? btn(ico('chart-no-axes-combined') + COPY.text0574, 'ort-ergebnis', '', 't-primary t-full') : '';
        const next = nextAfterPlace(scope), parent = parentOfCount(scope);
        const empty = scope.startsWith('place:') && !M.countable(S, scope).length && !roomNodes(scope).length;
        const hint = next !== parent ? ' · weiter zu ' + countPlaceName(next) : '';
        const label = countPlaceDone(scope) ? (next === parent ? COPY.text0575 + countPlaceName(parent) : COPY.text0576 + countPlaceName(next))
            : placeKind(scope) + (empty ? ' leer' : '') + COPY.text1050 + hint;
        return btn(ico('check') + ' ' + esc(label), 'ort-fertig', 'data-scope="' + esc(scope) + '"', 't-primary t-full');
    }
    function rememberCountPlace() {
        if (!walkIsCurrent() || !walk.id)
            return;
        try {
            port.previewNavigation?.setItem(countNavKey, JSON.stringify({ id: walk.id, actor: actorId, scope: countView,
                picker: $('.t-dialog[open] .c14-placegrid[data-place-intent="count"]')?.dataset.placeScope || null,
                done: [...walk.done], active: ['count', 'report'].includes(mode), landing: countLanding }));
        }
        catch { }
    }
    function restoreCountPlace() {
        try {
            const saved = JSON.parse(port.previewNavigation?.getItem(countNavKey) || 'null');
            if (!S.inventory || saved?.id !== S.inventory.id || saved.actor !== actorId)
                return null;
            walk = { id: saved.id, done: new Set(saved.done) };
            countView = saved.scope || 'all';
            countLanding = !!saved.landing;
            return saved.active ? saved : null;
        }
        catch {
            return null;
        }
    }
    function buildingDiagram() {
        const levels = Math.max(1, Math.min(6, S.floors.length));
        const distance = levels === 1 ? 0 : Math.min(17, 65 / (levels - 1));
        const roof = 'M19 57 100 20 179 56 98 94Z';
        const slabs = Array.from({ length: levels }, (_, i) => {
            const top = i === levels - 1;
            const y = (levels - i - 1) * distance;
            return '<g transform="translate(0 ' + y + ')" stroke-linejoin="round">' +
                '<path d="M19 57 98 94 179 56V61L98 99 19 62Z" fill="#225858" stroke="#75b8a8" stroke-width=".9"/>' +
                '<path d="' + roof + '" fill="' + (top ? '#72ab97' : '#2e6865') + '" stroke="' + (top ? '#c1eccd' : '#8bc8b4') + '" stroke-width="1.1"/>' +
                (top ? '<path d="M42 56 72 42 85 48 110 37 156 57 131 69 117 63 86 77Z M72 42 116 63 M86 49 98 55 84 62 M109 38 96 44 M130 46 117 52 120 54 M108 68 94 61" fill="none" stroke="#214f4d" stroke-width="1.3"/>' : '') +
                '</g>';
        }).join('');
        const height = 115 + distance * (levels - 1);
        return COPY.text1051 + height + '">' + slabs + '</svg>';
    }
    function countStart() {
        const resume = walkIsCurrent() && countView.startsWith('place:');
        const lastPlace = resume ? '<div class="v15-resume-place">' + placeHeading(countView, '', false) + '</div>' : '';
        const title = resume ? COPY.text1052 : COPY.text0577;
        const floors = S.floors.length;
        const floorCount = !resume && floors ? '<span class="inv-entry-meta">' + floors + ' ' + (floors === 1 ? COPY.text0666 : COPY.text1053) + '</span>' : '';
        const primary = btn('<span class="inv-entry-copy"><span class="inv-entry-main-icon">' + ico(resume ? 'clipboard-check' : 'map-pin') + '</span>' +
            '<strong>' + title + '</strong>' + floorCount + '</span>' + buildingDiagram(), resume ? 'ort-fortsetzen' : 'count-places', '', 't-primary inv-entry-main');
        const row = (action, icon, label, detail = '', attrs = '') => btn('<span class="inv-entry-row-icon">' + ico(icon) + '</span><strong>' + label + '</strong>' +
            (detail ? '<span class="inv-entry-detail">' + detail + '</span>' : ''), action, attrs, 'inv-entry-row');
        const articles = M.countable(S, 'all').length;
        const secondary = resume ? row('count-places', 'map-pin', COPY.text0578) : row('ort-alle', 'clipboard-check', COPY.text1054, articles + ' ' + (articles === 1 ? COPY.text0664 : COPY.text1055));
        return '<section class="c14-start v15-count-start inv-entry">' + lastPlace + '<div class="inv-entry-actions">' + primary +
            '<div class="inv-entry-list">' + secondary + row('scan-qr', 'scan-line', COPY.text1102) +
            row('mode', 'history', COPY.text0358, '', 'data-mode="history" data-menu-page="history"') + '</div></div></section>';
    }
    async function openCountPicker(scope = 'all') {
        await locations('all', 'count');
        if (scope !== 'all')
            await locations(scope, 'count');
    }
    function inventoryBase() {
        const inv = S.inventory;
        if (!inv && !countLanding && countView.startsWith('place:')) {
            return '<section class="c14-counthead v15-placehead" data-scope="' + esc(countView) + '">' +
                placeHeading(countView, '', false) + '<div class="c14-countactions">' +
                btn(ico('map-pin') + COPY.text1057, 'mobile-orte') +
                btn(COPY.text0356, 'start-count', 'data-scope="' + esc(countView) + '"', 't-primary') +
                '</div></section>';
        }
        if ((!inv && !(walkIsCurrent() && countView.startsWith('place:'))) || countLanding)
            return countStart();
        if (walkIsCurrent() && countView.startsWith('place:')) {
            const scope = countView, pl = place(scope.slice(6)), direct = (inv?.rows || []).filter(row => row.place === pl.id);
            const conflicts = inv ? M.countConflicts(S) : [], done = direct.filter(r => r.count !== null && !conflicts.includes(r.stock)).length;
            const kids = roomNodes(scope);
            const children = '<section class="c14-countplace"><div class="c14-placetitle"><strong>' + ico('layers') + COPY.text0579 + esc(scope) + '">' +
                kids.map(key => placeTile(key, countPlaceName(key))).join('') + newTile(scope, 'v14-add-location', COPY.text0580) + '</div></section>';
            const articles = COPY.text0581 +
                (kids.length ? COPY.text0582 : '') +
                '<div class="t-countgrid">' + direct.map(row => countCard(row, false, true)).join('') + newTile(scope, 'v14-add-article', COPY.text0533) + '</div></section>';
            const progress = direct.length ? '<div class="t-countprogress" aria-label="' + esc(done) + ' von ' + direct.length + COPY.text0777 + direct.map(row => '<span class="' + (conflicts.includes(row.stock) ? 'conflict' : row.count !== null ? 'done' : '') + '"></span>').join('') + '</div>' : '';
            const focus = direct.find(row => row.count === null);
            const action = direct.some(row => conflicts.includes(row.stock)) ? btn(ico('refresh-cw') + COPY.text0583, 'refresh-count', '', 't-warning-action') :
                finishPlaceControl(scope) || (focus ? btn(ico('arrow-right') + ' ' + esc(p(focus.product).name) + COPY.text1056, 'count-row', 'data-index="' + inv.rows.indexOf(focus) + '"', 't-primary') : '');
            const local = direct.length ? '<strong>' + done + ' / ' + direct.length + COPY.text0584 : COPY.text0585;
            return '<section class="c14-counthead v15-placehead" data-scope="' + esc(scope) + '">' + placeHeading(scope, local)
                + '<div class="c14-countactions">' + btn(ico('scan-line') + ' QR', 'scan-qr') + btn(ico('map-pin') + COPY.text1057, 'mobile-orte') + btn(COPY.text1058, 'pause-count') + '</div></section>' +
                progress + (direct.length || !kids.length ? articles + children : children + articles) + '<div class="c14-countbottom">' + action + '</div>';
        }
        const conflicts = M.countConflicts(S), done = inv.rows.filter(r => r.count !== null && !conflicts.includes(r.stock)).length;
        let visible = inv.rows;
        if (countView !== 'all') {
            const ids = new Set(M.countable(S, countView).map(r => r.id));
            visible = visible.filter(r => ids.has(r.stock));
            if (!visible.length) {
                countView = 'all';
                visible = inv.rows;
            }
        }
        const floors = S.floors.filter(f => inv.rows.some(row => place(row.place)?.floor === f.id));
        const grouped = S.places.map(pl => ({ place: pl, rows: visible.filter(r => r.place === pl.id) })).filter(x => x.rows.length);
        return (inv.importId || S.connection.receivingDraft ? COPY.text0586 : '') + '<section class="c14-counthead"><div><h2>' + done + ' <small>/ ' + inv.rows.length + COPY.text1059 + btn(ico('scan-line') + ' QR', 'scan-qr') + btn(ico('map-pin') + COPY.text1057, 'count-places') + btn(COPY.text1058, 'pause-count') + '</div></section><div class="t-countprogress" aria-label="' + esc(done) + ' von ' + inv.rows.length + COPY.text0777 + inv.rows.map(row => '<span class="' + (conflicts.includes(row.stock) ? 'conflict' : row.count !== null ? 'done' : '') + '"></span>').join('') + '</div><div class="c14-filter">' + btn(COPY.text1060, 'count-filter', 'data-scope="all" aria-pressed="' + (countView === 'all') + '"', countView === 'all' ? 'active' : '') + floors.map(f => btn(esc(placeName(f)), 'count-filter', 'data-scope="floor:' + f.id + '" aria-pressed="' + (countView === 'floor:' + f.id) + '"', countView === 'floor:' + f.id ? 'active' : '')).join('') + '</div>' + grouped.map(({ place: pl, rows }) => '<section class="c14-countplace"><div class="c14-placetitle"><strong>' + ico('map-pin') + ' ' + esc(displayPlacePath(pl.id)) + '</strong><span>' + rows.filter(r => r.count !== null && !conflicts.includes(r.stock)).length + ' / ' + rows.length + '</span></div><div class="t-countgrid">' + rows.map(row => countCard(row)).join('') + '</div></section>').join('') + '<div class="c14-countbottom">' + (conflicts.length ? btn(ico('refresh-cw') + ' ' + conflicts.length + COPY.text1061, 'refresh-count', '', 't-warning-action') : done === inv.rows.length ? btn(ico('chart-no-axes-combined') + COPY.text0587, 'close-count', '', 't-primary') : btn(ico('arrow-right') + COPY.text0588, 'next-count', '', 't-primary')) + '</div>';
    }
    function locations(scope = 'all', intent = 'manage', hinweis = null) {
        if (intent === 'count') {
            const kids = roomNodes(scope), type = scope === 'all' ? COPY.text0666 : COPY.text1019;
            const grid = kids.map(key => placeTile(key, countPlaceName(key), scope === 'all' ? 'layers' : 'map-pin')).join('') +
                newTile(scope, 'v14-add-location', type + COPY.text1023);
            const crumb = scope === 'all' ? kids.length + ' ' + (kids.length === 1 ? COPY.text0666 : COPY.text1053) : COPY.text0589;
            modal(scope === 'all' ? COPY.text0590 : countPlaceName(scope),
                (hinweis ? '<p class="v9-context" role="status">' + esc(hinweis) + '</p>' : '') +
                '<div class="c14-placetitle"><strong>' + ico('map-pin') + ' ' + esc(crumb) + '</strong><div class="v15-place-tools">' +
                (scope !== 'all' && session.capabilities.configure ? btn(ico('settings'), 'manage-count-place', 'data-scope="' + esc(scope) + '" aria-label="' + esc(placeKind(scope)) + ' verwalten"', 'v5-icon') : '') +
                btn(ico('qr-code'), 'v14-qr-create', 'data-scope="' + esc(scope) + COPY.text0591, 'v5-icon') + '</div></div>' +
                '<div class="c14-placegrid" data-place-scope="' + esc(scope) + '" data-place-intent="count">' + grid + '</div>', finishPlaceControl(scope) + '<div class="v14-picker-nav">' +
                btn(ico('chevron-left') + COPY.text1062, 'mobile-zurueck') + btn(ico('map-pin') + COPY.text1057, 'mobile-orte') + btn(ico('scan-line') + ' QR scannen', 'scan-qr') + '</div>');
            return;
        }
        const floor = scope.startsWith('floor:') ? S.floors.find(f => f.id === scope.slice(6)) : null, pl = scope.startsWith('place:') ? place(scope.slice(6)) : null;
        const children = scope === 'all' ? S.floors.map(f => placeTile('floor:' + f.id, f.name, 'layers')) : S.places.filter(p => p.kind !== 'process' && (pl ? p.parent === pl.id : p.floor === floor?.id && !p.parent)).map(p => placeTile('place:' + p.id, p.name));
        const rows = !pl ? [] : M.countable(S, scope).filter(row => row.place === pl.id), progress = scopeProgress(scope);
        modal(scope === 'all' ? (intent === 'count' ? COPY.text0592 : COPY.text1016) : simpleScopeName(scope), '<div class="c14-placegrid" data-place-scope="' + esc(scope) + '" data-place-intent="' + esc(intent) + '">' + children.join('') + '</div>' + (rows.length ? '<div class="c14-locationitems">' + rows.map(row => '<div>' + art(p(row.product)) + '<span><strong>' + esc(p(row.product).name + ' · ' + p(row.product).variant) + '</strong><small>' + esc(displayPlacePath(row.place)) + '</small></span>' + btn(intent === 'count' ? COPY.text0963 : COPY.text0897, intent === 'count' ? 'count-stock' : 'stock-open', 'data-stock="' + esc(row.id) + '"') + '</div>').join('') + '</div>' : '') + (!children.length && !rows.length ? '<div class="c14-empty">' + ico('package-open') + COPY.text0593 : '') +
            (scope === 'all' ? '' : removalOptions((floor ? COPY.text0666 : placeKind(scope)) + ' verwalten', [[floor ? 'floor' : 'place', floor?.id || pl.id], ...rows.map(row => ['stock', row.id])])), (progress.total ? btn(ico('clipboard-check') + ' ' + (scope === 'all' ? COPY.text0594 : COPY.text0595), 'location-count', 'data-scope="' + esc(scope) + '"', 't-primary t-full') : '') + (intent === 'manage' && session.capabilities.count && scope !== 'all' ? btn(ico('qr-code') + COPY.text1063, 'location-label', 'data-kind="' + (floor ? 'floor' : 'place') + '" data-target="' + (floor?.id || pl.id) + '"', 't-full') : '') + (intent === 'manage' && session.capabilities.configure ? btn(ico('plus') + COPY.text0527, 'location-new', 'data-floor="' + (floor?.id || pl?.floor || '') + '" data-parent="' + (pl?.id || '') + '"', 't-full') : '') + btn(COPY.text0743, 'dialog-back', '', 't-full'));
    }
    function newLocation(floorId = null, parentId = null) {
        if (!S.floors.length) {
            modal(COPY.firstLocationTitle, COPY.firstLocationFields, btn(COPY.firstLocationButton, 'host-floor-save', '', 't-primary t-full') + btn(COPY.text0743, 'close', '', 't-full'));
            return;
        }
        newLocationV13();
        if (floorId)
            $('#c13-floor').value = floorId;
        if (parentId)
            $('#c13-parent').value = parentId;
    }
    async function inventoryScopeDialog(requested = null, code = null) {
        if (!requested) {
            await locations('all', 'count');
            return;
        }
        await selectCountPlace(requested, code);
    }
    async function selectCountPlace(scope, code = null) {
        if (scope.startsWith('stock:')) {
            const stock = r(scope.slice(6));
            if (!stock)
                throw Error(COPY.text0597);
            scope = 'place:' + stock.place;
        }
        if (scope !== 'all' && !scope.startsWith('floor:') && !scope.startsWith('place:'))
            throw Error(COPY.text0598);
        const ortGewaehlt = scope.startsWith('place:');
        if (ortGewaehlt || scope === 'all') {
            const incoming = await port.load({ kind: 'inventory', ortId: ortGewaehlt ? scope.slice(6) : null });
            if (scope === 'all' && !incoming.view.inventory) {
                await locations('all', 'count', INVENTUR.keineGesamtinventur);
                return;
            }
            const vorherigeSitzung = S.inventory?.id;
            const { activeWork, receivingDraft } = S.connection;
            session = incoming;
            planner.accept(incoming);
            S = incoming.view;
            S.connection.activeWork = activeWork;
            S.connection.receivingDraft = receivingDraft;
            savedRaw = incoming.revision;
            actorId = incoming.actor.id;
            walk = { id: S.inventory?.id || null,
                done: vorherigeSitzung && vorherigeSitzung === S.inventory?.id ? walk?.done ?? new Set() : new Set() };
        }
        mode = 'count';
        countLanding = scope.startsWith('floor:');
        close();
        countView = scope;
        render();
        if (countLanding)
            await openCountPicker(scope);
        if (code) {
            qrIntent = 'count';
            await openQr(code);
        }
    }
    async function openQr(code) {
        const target = (await callExternal({ kind: 'qr.resolve', code })).value;
        if (qrIntent === 'count') {
            if (target.kind === 'group') {
                const rows = M.countable(S, 'group:' + target.group);
                modal(g(target.group)?.name || COPY.text0667, '<div class="c14-locationitems">' + rows.map(row => '<div>' + art(p(row.product)) + '<span><strong>' + esc(p(row.product).name + ' · ' + p(row.product).variant) + '</strong><small>' + esc(displayPlacePath(row.place)) + '</small></span>' +
                    btn(COPY.text0963, 'count-stock', 'data-stock="' + esc(row.id) + '"') + '</div>').join('') + '</div>', btn(COPY.text0743, 'dialog-back', '', 't-full'));
                return;
            }
            if (target.kind === 'stock') {
                const row = r(target.stock);
                await selectCountPlace('place:' + row.place);
                scanContext = { product: row.product, stock: row.id };
                await amount(row.product, 'count', S.inventory.rows.findIndex(x => x.stock === row.id));
            }
            else
                await selectCountPlace(target.scope || 'all');
            return;
        }
        if (target.kind === 'stock') {
            const row = r(target.stock), item = M.product(S, row.product);
            if (row.state !== 'reserve' && !orderContext)
                qrIntent = 'count';
            if (qrIntent === 'count') {
                if (S.inventory && !S.inventory.rows.some(r => r.stock === row.id)) {
                    await inventoryScopeDialog('stock:' + row.id, code);
                    return;
                }
                if (!S.inventory)
                    await put(M.startCount(S, 'stock:' + row.id));
                scanContext = { product: item.id, stock: row.id };
                mode = 'count';
                render();
                amount(item.id, 'count', S.inventory.rows.findIndex(r => r.stock === row.id));
                return;
            }
            if (!navRendering)
                activeRuns.delete(item.id);
            scanContext = { product: item.id, stock: row.id };
            group = item.group;
            family = groupIsAbrasive(group) ? item.family : 'all';
            mode = 'take';
            render();
            modal(COPY.text0308, '<div class="v6-recognized"><span>' + ico('check') + ' QR zugeordnet</span><b>' + esc(displayPlacePath(row.place)) + '</b></div>' + singleCard(p(item.id)), btn(COPY.text0599, 'dialog-back', '', 't-full'));
            return;
        }
        const scope = target.kind === 'group' ? 'group:' + target.group : target.scope;
        if (qrIntent === 'count') {
            const rows = M.countable(S, scope);
            if (!rows.length) {
                modal(COPY.text0600, '<div class="c14-empty">' + ico('package-open') + '</div>', btn(COPY.text0743, 'dialog-back', '', 't-full'));
                return;
            }
            if (S.inventory && !rows.every(row => S.inventory.rows.some(r => r.stock === row.id))) {
                await inventoryScopeDialog(scope);
                return;
            }
            await selectCountPlace(scope);
            return;
        }
        if (target.kind === 'group') {
            await openQrV12(code);
            return;
        }
        locations(scope, 'manage');
    }
    listen(root, 'click', async (e) => {
        const el = e.target.closest('button[data-act]');
        if (!el || el.disabled)
            return;
        try {
            switch (el.dataset.act) {
                case 'count-places':
                    locations('all', 'count');
                    break;
                case 'choose-place': {
                    const grid = el.closest('.c14-placegrid');
                    const intent = grid?.dataset.placeIntent || (mode === 'count' ? 'count' : 'manage');
                    if (intent === 'count' && el.dataset.scope.startsWith('place:'))
                        await selectCountPlace(el.dataset.scope);
                    else
                        await locations(el.dataset.scope, intent);
                    break;
                }
                case 'mobile-orte':
                    if ($('.c14-placegrid[data-place-intent="count"]') && $('.t-dialog').open) {
                        if (currentCountScope() !== 'all')
                            await locations('all', 'count');
                    }
                    else {
                        mode = 'count';
                        render();
                        await locations('all', 'count');
                    }
                    break;
                case 'mobile-zurueck':
                    await countPageBack();
                    break;
                case 'ort-fortsetzen':
                    await selectCountPlace(countView);
                    break;
                case 'ort-alle':
                    await selectCountPlace('all');
                    break;
                case 'ort-fertig': {
                    const scope = el.dataset.scope;
                    if (!countPlaceReady(scope))
                        break;
                    walk.done.add(scope);
                    const next = nextAfterPlace(scope);
                    await selectCountPlace(next);
                    break;
                }
                case 'ort-ergebnis':
                    if (!S.inventory || !countPlaceReady('all'))
                        break;
                    close();
                    activeReport = S.inventory.id;
                    reportPanel = 'dashboard';
                    reportFilter = 'all';
                    mode = 'report';
                    render();
                    break;
                case 'count-filter':
                    countView = el.dataset.scope;
                    render();
                    break;
                case 'next-count': {
                    const conflicts = M.countConflicts(S), ids = new Set(M.countable(S, countView).map(r => r.id));
                    let idx = S.inventory.rows.findIndex(r => ids.has(r.stock) && r.count === null && !conflicts.includes(r.stock));
                    if (idx < 0)
                        idx = S.inventory.rows.findIndex(r => r.count === null && !conflicts.includes(r.stock));
                    if (idx >= 0)
                        amount(S.inventory.rows[idx].product, 'count', idx);
                    break;
                }
                case 'count-stock': {
                    const stock = el.dataset.stock;
                    const a = M.ensureLabel(S, 'stock', stock);
                    await put(a.state);
                    qrIntent = 'count';
                    await openQr(a.label.code);
                    break;
                }
                case 'location-count': {
                    const scope = el.dataset.scope;
                    if (S.inventory && !M.countable(S, scope).every(row => S.inventory.rows.some(r => r.stock === row.id))) {
                        await inventoryScopeDialog(scope);
                        break;
                    }
                    await selectCountPlace(scope);
                    break;
                }
            }
        }
        catch (err) {
            fail(err);
        }
    });
    // Capture the destination before the older event dispatcher handles these commands.
    listen(root, 'click', async (e) => {
        const el = e.target.closest('button[data-act]');
        if (!el || el.disabled)
            return;
        if (el.dataset.act === 'inventory-extend' || el.dataset.act === 'location-new') {
            e.stopImmediatePropagation();
            try {
                if (el.dataset.act === 'inventory-extend')
                    await selectCountPlace(el.dataset.scope || 'all', el.dataset.code || null);
                else
                    newLocation(el.dataset.floor || null, el.dataset.parent || null);
            }
            catch (err) {
                fail(err);
            }
        }
    }, true);
    async function countPageBack() {
        if ($('.t-dialog').open) {
            await navigateBack();
            return;
        }
        if (mode !== 'count' && returnToFunctionMenu())
            return;
        if (mode === 'report') {
            mode = 'count';
            if (!S.inventory) {
                walk = null;
                countView = 'all';
                countLanding = true;
            }
            render();
            return;
        }
        if (mode !== 'count') {
            if (mode !== 'take') {
                close();
                mode = 'take';
                render();
            }
            return;
        }
        if (!countLanding && countView.startsWith('place:')) {
            const parent = parentOfCount(countView);
            if (parent.startsWith('place:'))
                await selectCountPlace(parent);
            else {
                countLanding = true;
                render();
                await openCountPicker(parent);
            }
            return;
        }
        if (returnToFunctionMenu())
            return;
        close();
        mode = 'take';
        render();
    }
    let browserCountGuard = false;
    const browserCountKey = runtime.newId();
    function updateCountNavigation() {
        rememberCountPlace();
        if (mode === 'take' && !$('.t-dialog[open]'))
            functionMenuOrigin = null;
        const active = mode !== 'take' || Boolean($('.t-dialog[open]'));
        if (active) {
            const home = $('.v5-head .v9-home');
            if (home) {
                home.dataset.act = 'mobile-zurueck';
                home.setAttribute('aria-label', COPY.text0601);
            }
        }
        if (active && !browserCountGuard) {
            window.history.pushState({ ...window.history.state, countNavigation: browserCountKey }, '');
            browserCountGuard = true;
        }
        else if (!active && browserCountGuard) {
            browserCountGuard = false;
            if (window.history.state?.countNavigation === browserCountKey)
                window.history.back();
        }
    }
    const backFromBrowser = () => {
        if (destroyed || !browserCountGuard)
            return;
        browserCountGuard = false;
        const task = async () => { await countPageBack(); hostDecorate(); };
        chain = chain.then(task, task);
    };
    window.addEventListener('popstate', backFromBrowser);
    listeners.push(() => window.removeEventListener('popstate', backFromBrowser));
    // History holds view state and drafts, never a previous copy of stock or bookings.
    let navCurrent = null, navParents = [], navRendering = false, navDepth = 0, navOrigin = null, navDrafts = new Map();
    const editableDialogs = new Set([COPY.text0840, COPY.text1065, COPY.text1066, COPY.text1067, COPY.text1068, COPY.text1069, 'amount', COPY.text1070, COPY.text1071, COPY.text1072, COPY.text1073, COPY.text1074]);
    const dismissedForms = new Map();
    function formContext(key) {
        return JSON.stringify([actorId, session.mode, S.inventory?.id, mode, group, family, countView, S.connection.activeWork, key]);
    }
    let parkedInventory = null;
    function leaveForStockHome() {
        if (mode === 'count' || mode === 'report') {
            parkedInventory = {
                inventoryId: S.inventory?.id, actorId, page: pageFrame(), countLanding,
                dialog: $('.t-dialog').open ? captureNavigation() : null,
                parents: [...navParents], origin: navOrigin, drafts: new Map(navDrafts),
                activeReport, reportPanel, reportFilter
            };
        }
        close();
        mode = 'take';
        render();
    }
    async function resumeFromStockHome() {
        const frame = parkedInventory;
        parkedInventory = null;
        if (!frame || frame.actorId !== actorId || frame.inventoryId !== S.inventory?.id)
            return false;
        close();
        countLanding = frame.countLanding;
        activeReport = frame.activeReport;
        reportPanel = frame.reportPanel;
        reportFilter = frame.reportFilter;
        restorePage(frame.page);
        if (frame.dialog) {
            navParents = frame.parents;
            navOrigin = frame.origin;
            navDrafts = frame.drafts;
            await restoreNavigation(frame.dialog);
        }
        return true;
    }
    const cloneView = v => v == null ? v : JSON.parse(JSON.stringify(v));
    function pageFrame() { return { mode, group, family, countView }; }
    function restorePage(frame) {
        if (!frame)
            return;
        const selectedGroup = g(frame.group) ? frame.group : (S.groups[0]?.id || '');
        const selectedFamily = selectedGroup === frame.group ? frame.family :
            S.products.some(item => item.group === selectedGroup && item.family === 'belt') ? 'belt' : 'all';
        const deletedPlace = frame.countView?.startsWith('place:') && !place(frame.countView.slice(6));
        const deletedFloor = frame.countView?.startsWith('floor:') && !S.floors.some(f => f.id === frame.countView.slice(6));
        const selectedScope = deletedPlace || deletedFloor ? 'all' : frame.countView;
        if (mode !== frame.mode || group !== selectedGroup || family !== selectedFamily || countView !== selectedScope) {
            mode = frame.mode;
            group = selectedGroup;
            family = selectedFamily;
            countView = selectedScope;
            render();
        }
    }
    function captureNavigation() {
        if (!navCurrent)
            return null;
        const d = $('.t-dialog');
        return { ...navCurrent,
            fields: [...d.querySelectorAll('input:not([type=file]),select,textarea')].map((el, index) => ({ id: el.id, index, value: el.value, checked: el.checked })),
            details: [...d.querySelectorAll('details')].map(el => el.open), scroll: d.querySelector('.t-modalbody')?.scrollTop || 0,
            focus: d.contains(document.activeElement) ? document.activeElement.id : null,
            focusControl: d.contains(document.activeElement) && document.activeElement.dataset.act
                ? { ...document.activeElement.dataset } : null,
            revision: savedRaw, page: pageFrame(), view: cloneView({ qbox, newForm, photo, scanContext, printJobId, printSelection, qrIntent, dialogReturn, countInputMode }) };
    }
    async function restoreNavigation(frame) {
        navRendering = true;
        navCurrent = frame;
        try {
            const v = frame.view;
            if (v) {
                qbox = cloneView(v.qbox);
                newForm = cloneView(v.newForm);
                photo = v.photo;
                scanContext = cloneView(v.scanContext);
                printJobId = v.printJobId;
                printSelection = cloneView(v.printSelection);
                qrIntent = v.qrIntent;
                dialogReturn = v.dialogReturn;
                countInputMode = v.countInputMode;
            }
            restorePage(frame.page);
            await frame.draw(...frame.args);
            // Reconstruct from current data, then restore the unsaved input and its original revision guard.
            if (v?.qbox && ['amount', 'openQr'].includes(frame.name) && $('.t-dialog').open) {
                qbox = cloneView(v.qbox);
                drawAmount();
            }
            if (v?.newForm && frame.name === COPY.text1069) {
                newForm = cloneView(v.newForm);
                drawNew();
            }
            const d = $('.t-dialog'), inputs = [...d.querySelectorAll('input:not([type=file]),select,textarea')];
            for (const field of frame.fields || []) {
                const el = field.id ? d.querySelector('[id="' + CSSescape(field.id) + '"]') : inputs[field.index];
                if (el) {
                    el.value = field.value;
                    el.checked = field.checked;
                }
            }
            [...d.querySelectorAll('details')].forEach((el, i) => el.open = !!frame.details?.[i]);
            if (d.querySelector('.t-modalbody'))
                d.querySelector('.t-modalbody').scrollTop = frame.scroll || 0;
            if (frame.focus)
                d.querySelector('[id="' + CSSescape(frame.focus) + '"]')?.focus({ preventScroll: true });
            else if (frame.focusControl) {
                const control = [...d.querySelectorAll('button[data-act]')].find(button => Object.entries(frame.focusControl).every(([key, value]) => button.dataset[key] === value));
                control?.focus({ preventScroll: true });
            }
            if (frame.name === COPY.text1069)
                updateDuplicate();
            if (frame.name === COPY.text1074 && $('#v14-article-query'))
                $('#v14-known-articles').innerHTML = articleChoices($('#v14-article-query').value, frame.args[0]);
        }
        finally {
            navRendering = false;
            decorateNavigation();
        }
    }
    function CSSescape(value) { return String(value).replace(/["\\]/g, '\\$&'); }
    function clearNavigation() {
        if (navRendering || navDepth)
            return;
        navCurrent = null;
        navParents = [];
        navOrigin = null;
        navDrafts.clear();
    }
    function decorateNavigation() {
        const head = $('.t-modalhead');
        if (!head)
            return;
        head.querySelectorAll('[data-act="dialog-back"],[data-act="nav-back"]').forEach(el => el.remove());
        if (navCurrent?.name !== COPY.text1069)
            head.querySelector('[data-act="new-back"]')?.remove();
        if (navParents.length && !head.querySelector('[data-act="new-back"]')) {
            head.insertAdjacentHTML('afterbegin', btn(ico('chevron-left'), 'nav-back', COPY.text0602, 'v9-back'));
        }
        const x = head.querySelector('[data-act="close"]');
        if (x)
            x.setAttribute('aria-label', navParents.length ? COPY.text0601 : COPY.text0603);
        icons();
    }
    async function navigateBack() {
        stopCamera();
        const current = captureNavigation();
        if (current && editableDialogs.has(current.name))
            dismissedForms.set(formContext(current.key), current);
        if (navParents.length) {
            if (current)
                navDrafts.set(current.key, current);
            await restoreNavigation(navParents.pop());
            return;
        }
        const origin = navOrigin;
        navCurrent = null;
        navParents = [];
        navOrigin = null;
        dialogReturn = null;
        scanContext = null;
        close();
        restorePage(origin?.page);
        if (origin?.element?.isConnected)
            origin.element.focus({ preventScroll: true });
        else if (origin?.element?.dataset.act === 'article-locations')
            root.querySelector('[data-act="article-locations"][data-id="' + CSSescape(origin.element.dataset.id) + '"]')?.focus({ preventScroll: true });
    }
    function wrapNavigation(name, draw) {
        return async function (...args) {
            if (navRendering || navDepth)
                return await draw(...args);
            const key = name + JSON.stringify(args), parentIndex = navParents.findLastIndex(f => f.key === key);
            if (parentIndex >= 0) {
                const frame = navParents[parentIndex];
                navParents = navParents.slice(0, parentIndex);
                await restoreNavigation(frame);
                return;
            }
            const current = $('.t-dialog').open ? captureNavigation() : null;
            if (current && current.key !== key) {
                navParents.push(current);
                navDrafts.set(current.key, current);
            }
            if (!$('.t-dialog').open) {
                navParents = [];
                navOrigin = { element: document.activeElement, page: pageFrame() };
            }
            const formKey = formContext(key), draft = navDrafts.get(key) || dismissedForms.get(formKey);
            dismissedForms.delete(formKey);
            if (editableDialogs.has(name) && draft?.revision === savedRaw) {
                await restoreNavigation(draft);
                return;
            }
            const previousParents = [...navParents];
            navCurrent = { name, key, args: cloneView(args), draw };
            navDepth++;
            try {
                return await draw(...args);
            }
            catch (err) {
                if (current && current.key !== key) {
                    navParents = previousParents.slice(0, -1);
                    await restoreNavigation(current);
                }
                else if (current) {
                    await restoreNavigation(current);
                }
                else {
                    navCurrent = null;
                    navParents = [];
                }
                throw err;
            }
            finally {
                navDepth--;
                if (!$('.t-dialog').open) {
                    clearNavigation();
                }
                else
                    decorateNavigation();
            }
        };
    }
    async function returnToRecognized() {
        const idx = navParents.findLastIndex(f => f.name === 'openQr' && !f.view?.qbox);
        if (idx < 0)
            return false;
        const frame = navParents[idx];
        navParents = navParents.slice(0, idx);
        navCurrent = frame;
        navRendering = true;
        try {
            qbox = null;
            await frame.draw(...frame.args);
        }
        finally {
            navRendering = false;
            decorateNavigation();
        }
        return true;
    }
    function newGroupDialog() { modal(COPY.text1075, COPY.text1076, btn(COPY.text0278, 'save-group', '', 't-primary t-full')); }
    function resolveDialog(line) { modal(COPY.text1077, '<div class="t-resolvegrid">' + S.products.filter(p => p.family === 'belt').map(item => btn('<strong>' + esc(item.variant) + '</strong><span>' + esc(item.size) + '</span>', 'resolve-pick', 'data-line="' + esc(line) + '" data-id="' + esc(item.id) + '"')).join('') + '</div>'); }
    function openExistingDialog(id) { const item = p(id); group = item.group; family = groupIsAbrasive(group) ? item.family : 'all'; mode = 'take'; render(); modal(item.name, singleCard(item), btn(COPY.text0743, 'dialog-back', '', 't-full')); }
    function installNavigation() {
        addAtLocation = wrapNavigation(COPY.text1072, addAtLocation);
        chooseArticleHere = wrapNavigation(COPY.text1074, chooseArticleHere);
        newArticleHere = wrapNavigation(COPY.text1073, newArticleHere);
        locationLabel = wrapNavigation(COPY.text0899, locationLabel);
        // Explicit screen renderers. Quantity edits and progress updates do not add history entries.
        more = wrapNavigation('more', more);
        inventurArchiv = wrapNavigation('inventurArchiv', inventurArchiv);
        inventurArchivEintrag = wrapNavigation('inventurArchivEintrag', inventurArchivEintrag);
        settingsModal = wrapNavigation(COPY.text0840, settingsModal);
        articleLocations = wrapNavigation(COPY.text1078, articleLocations);
        reviewRemoval = wrapNavigation(COPY.text0839, reviewRemoval);
        routeModal = wrapNavigation(COPY.text1070, routeModal);
        businessSettings = wrapNavigation(COPY.text1065, businessSettings);
        priceHistory = wrapNavigation(COPY.text1079, priceHistory);
        labelsDialog = wrapNavigation(COPY.text1080, labelsDialog);
        printResult = wrapNavigation(COPY.text1081, printResult);
        scanDialog = wrapNavigation(COPY.text1082, scanDialog);
        openQr = wrapNavigation('openQr', openQr);
        amount = wrapNavigation('amount', amount);
        confirmReopenCount = wrapNavigation(COPY.text1083, confirmReopenCount);
        newMaterial = wrapNavigation(COPY.text1069, newMaterial);
        allGroups = wrapNavigation(COPY.text0841, allGroups);
        locations = wrapNavigation('locations', locations);
        newLocation = wrapNavigation(COPY.text1068, newLocation);
        inventoryScopeDialog = wrapNavigation(COPY.text1084, inventoryScopeDialog);
        purchases = wrapNavigation('purchases', purchases);
        purchaseDetail = wrapNavigation(COPY.text1085, purchaseDetail);
        deliveryForm = wrapNavigation(COPY.text1066, deliveryForm);
        invoiceForm = wrapNavigation(COPY.text1067, invoiceForm);
        procurementDialog = wrapNavigation(COPY.text1086, procurementDialog);
        draftView = wrapNavigation(COPY.text1087, draftView);
        peopleDialog = wrapNavigation(COPY.text1088, peopleDialog);
        orderDialog = wrapNavigation(COPY.text1089, orderDialog);
        costStatistics = wrapNavigation(COPY.text1090, costStatistics);
        showCostProof = wrapNavigation(COPY.text1091, showCostProof);
        eventDetail = wrapNavigation(COPY.text1092, eventDetail);
        reportDetail = wrapNavigation(COPY.text1093, reportDetail);
        reportProof = wrapNavigation(COPY.text1094, reportProof);
        reportNeeds = wrapNavigation(COPY.text1095, reportNeeds);
        dashboardStock = wrapNavigation(COPY.text1096, dashboardStock);
        dashboardProduct = wrapNavigation(COPY.text1097, dashboardProduct);
        dashboardValues = wrapNavigation(COPY.text1098, dashboardValues);
        workflowHelp = wrapNavigation(COPY.text1099, workflowHelp);
        newGroupDialog = wrapNavigation(COPY.text1071, newGroupDialog);
        resolveDialog = wrapNavigation(COPY.text1100, resolveDialog);
        openExistingDialog = wrapNavigation(COPY.text1101, openExistingDialog);
        listen(root, 'click', async (e) => {
            const el = e.target.closest('button[data-act]');
            if (!el || el.disabled)
                return;
            if (['close', 'dialog-back', 'nav-back'].includes(el.dataset.act)) {
                e.preventDefault();
                e.stopImmediatePropagation();
                await navigateBack();
            }
        }, true);
    }
    installNavigation();
    listen(root, 'click', async (e) => {
        const control = e.target.closest?.('button[data-act]');
        if (!control || control.disabled)
            return;
        const { act, kind, target, scope } = control.dataset;
        if (act === 'article-locations') {
            e.stopImmediatePropagation();
            control.focus({ preventScroll: true });
            await articleLocations(control.dataset.id);
            return;
        }
        if (!['remove-review', 'remove-confirm', 'manage-count-place'].includes(act))
            return;
        e.stopImmediatePropagation();
        if (act === 'remove-review')
            await reviewRemoval(kind, target);
        else if (act === 'remove-confirm')
            await commitRemoval(kind, target);
        else if (session.capabilities.configure)
            await locations(scope, 'manage');
    }, true);
    listeners.push(watchMobileMenu(root));
    listen(root, 'click', async (event) => {
        const pressed = event.target.closest('button[data-act]');
        const action = pressed?.dataset.act;
        if (action === 'v15-dock-lager') {
            event.stopImmediatePropagation();
            leaveForStockHome();
            return;
        }
        if (parkedInventory && mode === 'take' && (action === 'v14-mobile-inventory' || (action === 'mode' && pressed.dataset.mode === 'count'))) {
            event.stopImmediatePropagation();
            if (!await resumeFromStockHome()) {
                close();
                mode = 'count';
                render();
            }
            return;
        }
        if (!['v14-mobile-inventory', 'v15-to-material', 'v15-analysis', 'v15-scan-archive', 'v15-start-scan'].includes(action))
            return;
        event.stopImmediatePropagation();
        if (action === 'v15-scan-archive') {
            modal(COPY.text0604, COPY.text0605, btn(COPY.text0606, 'v15-start-scan', '', 't-primary t-full') +
                btn(COPY.text0607, 'close', '', 't-full'));
            return;
        }
        close();
        if (action === 'v15-analysis' && S.inventory) {
            reportPanel = 'dashboard';
            reportFilter = 'all';
            activeReport = S.inventory.id;
            mode = 'report';
        }
        else
            mode = action === 'v15-to-material' ? 'take' : 'count';
        render();
        if (action === 'v15-start-scan')
            scanDialog();
    }, true);
    listen(root, 'click', async (e) => {
        const el = e.target.closest('button[data-act]');
        if (!el || el.disabled)
            return;
        try {
            if (el.dataset.act === 'host-floor-save') {
                const withFloor = M.addFloor(S, $('#host-floor-name').value);
                const floor = withFloor.floors.at(-1);
                const next = M.addLocation(withFloor, $('#host-place-name').value, floor.id, null);
                await put(next);
                locations('place:' + S.places.at(-1).id);
            }
            else if (el.dataset.act === 'capture-label') {
                if ($('#t-new-name'))
                    newForm.name = $('#t-new-name').value;
                newForm.variant = $('#t-new-variant')?.value || newForm.variant;
                newForm.size = $('#t-new-size')?.value || newForm.size;
                const out = await callExternal({ kind: 'material.capture' });
                if (typeof out.value?.photo === 'string' && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(out.value.photo))
                    photo = out.value.photo;
                drawNew();
            }
            else if (el.dataset.act === 'host-inbox')
                await callExternal({ kind: 'inbox.open' });
            else if (el.dataset.act === 'host-orders')
                await callExternal({ kind: 'orders.open' });
            else if (el.dataset.act === 'open-import') {
                importId = el.dataset.import;
                render();
            }
        }
        catch (err) {
            fail(err);
        }
    });
    const savedRoute = restoreCountPlace();
    await openEntry(savedRoute && (!entry || entry.kind === 'material') ? { kind: 'inventory' } : entry || { kind: 'material' });
    if (savedRoute?.picker && mode === 'count') {
        await openCountPicker(savedRoute.picker);
        hostDecorate();
    }
    listeners.push(installGlass(root));
    if (port.subscribe)
        listeners.push(port.subscribe(() => { chain = chain.then(() => reload(true)).catch(fail); }));
    return handle;
}
