import { LAGER_OBERFLAECHE_COPY as COPY } from "../../../../ui/lagerOberflaecheCopy.ts";
/* Presentation only. This layer never reads or writes application state. */
export function installGlass(root) {
    if (!root)
        return () => { };
    let disposed = false, resize = null;
    const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    const fine = () => window.matchMedia?.('(hover:hover) and (pointer:fine)').matches === true;
    const request = fn => window.requestAnimationFrame ? window.requestAnimationFrame(fn) : setTimeout(fn, 0);
    let previousPill = null, lastShell = null, lastView = null, lastPicker = null, queued = false, spotFrame = 0, spot = null;
    function reveal(cards) {
        if (reduced())
            return;
        cards.forEach((card, i) => {
            card.style.setProperty('--v8-delay', Math.min(i, 5) * 45 + 'ms');
            card.classList.add('v8-enter');
        });
    }
    function positionPill(nav, animate = false) {
        const selected = nav.querySelector('button.selected');
        if (!selected)
            return;
        const a = nav.getBoundingClientRect(), b = selected.getBoundingClientRect();
        if (!b.width || !a.width)
            return;
        let pill = nav.querySelector('.v8-active-pill');
        if (!pill) {
            pill = document.createElement('span');
            pill.className = 'v8-active-pill';
            pill.setAttribute('aria-hidden', 'true');
            nav.prepend(pill);
        }
        const rect = { x: b.left - a.left - nav.clientLeft, y: b.top - a.top - nav.clientTop, w: b.width, h: b.height };
        const set = r => { pill.style.width = r.w + 'px'; pill.style.height = r.h + 'px'; pill.style.transform = 'translate(' + r.x + 'px,' + r.y + 'px)'; };
        if (animate && previousPill && !reduced()) {
            pill.style.transition = 'none';
            set(previousPill);
            // Commit the former tab's position before the newly rendered tab starts sliding.
            pill.getBoundingClientRect();
            pill.style.transition = '';
            set(rect);
        }
        else
            set(rect);
        previousPill = rect;
        nav.classList.add('v8-sliding');
    }
    function decorate() {
        if (disposed)
            return;
        const shell = root.querySelector('.t-shell');
        if (shell && shell !== lastShell) {
            lastShell = shell;
            const nav = shell.querySelector('.t-categories');
            if (nav)
                positionPill(nav, true);
            const key = [shell.querySelector('h1')?.textContent, shell.querySelector('.v5-mode')?.textContent,
                shell.querySelector('.t-categories .selected')?.dataset.id, shell.querySelector('.v5-familytabs .selected')?.dataset.id,
                shell.querySelector('.c14-counthead')?.dataset.scope, shell.querySelector('.inv-entry-main')?.dataset.act].join(':');
            if (key !== lastView) {
                lastView = key;
                reveal(shell.querySelectorAll('.t-single,.t-variant,.t-countcard,.inv-entry-main,.inv-entry-row'));
            }
        }
        const picker = root.querySelector('dialog[open] .c14-placegrid');
        const pickerKey = picker ? [picker.dataset.placeIntent, picker.dataset.placeScope].join(':') : null;
        if (pickerKey !== lastPicker) {
            lastPicker = pickerKey;
            if (picker)
                reveal(picker.querySelectorAll('.c14-place'));
        }
        root.querySelectorAll('.v7-motion:not([data-glass-effect])').forEach(node => {
            node.dataset.glassEffect = 'true';
            node.insertAdjacentHTML('beforeend', COPY.text0671);
        });
    }
    const observer = new MutationObserver(() => { if (queued)
        return; queued = true; queueMicrotask(() => { queued = false; decorate(); }); });
    observer.observe(root, { childList: true, subtree: true });
    decorate();
    const pointer = e => {
        if (!fine() || reduced())
            return;
        const card = e.target.closest('.t-single,.t-variant');
        if (!card || !root.contains(card))
            return;
        spot = { card, x: e.clientX, y: e.clientY };
        if (spotFrame)
            return;
        spotFrame = request(() => { spotFrame = 0; const current = spot; if (!current?.card.isConnected)
            return; const rect = current.card.getBoundingClientRect(); current.card.style.setProperty('--v8-glow-x', (current.x - rect.left) + 'px'); current.card.style.setProperty('--v8-glow-y', (current.y - rect.top) + 'px'); });
    };
    root.addEventListener('pointermove', pointer, { passive: true });
    const reposition = () => { const nav = root.querySelector('.t-categories'); if (nav)
        positionPill(nav); };
    if (window.ResizeObserver) {
        let width = root.querySelector('.t-viewport').clientWidth;
        resize = new ResizeObserver(([entry]) => {
            if (Math.abs(entry.contentRect.width - width) < .5)
                return;
            width = entry.contentRect.width;
            reposition();
        });
        resize.observe(root.querySelector('.t-viewport'));
    }
    else
        window.addEventListener('resize', reposition, { passive: true });
    return () => { disposed = true; observer.disconnect(); resize?.disconnect(); root.removeEventListener('pointermove', pointer); window.removeEventListener('resize', reposition); if (spotFrame)
        window.cancelAnimationFrame?.(spotFrame); };
}
