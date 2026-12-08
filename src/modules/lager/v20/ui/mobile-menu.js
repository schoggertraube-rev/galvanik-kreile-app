import { LAGER_OBERFLAECHE_COPY as COPY } from "../../../../ui/lagerOberflaecheCopy.ts";
const rootDock = 'v14-mobile-dock';
const dialogDock = 'v15-dialog-dock';
export function watchMobileMenu(root) {
    const media = root.ownerDocument.defaultView.matchMedia?.('(max-width:1100px)');
    if (!media)
        return () => { };
    const update = () => root.classList.toggle('v15-handheld', media.matches);
    update();
    if (media.addEventListener) {
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }
    media.addListener?.(update);
    return () => media.removeListener?.(update);
}
function makeDock(root, { mode, inventory, button, icon }, dialog) {
    const inventoryArea = mode === 'count' || mode === 'report';
    const dock = root.ownerDocument.createElement('nav');
    dock.className = 'v15-dock ' + (dialog ? dialogDock : rootDock);
    dock.setAttribute('aria-label', inventoryArea ? COPY.text0738 : COPY.text0739);
    const link = (action, label, glyph, current = false, attrs = '') => button('<span class="v15-nav-symbol" aria-hidden="true">' + icon(glyph) + '</span><span>' + label + '</span>', action, (current ? 'aria-current="page" ' : '') + attrs, 'v15-dock-button');
    const material = mode === 'take' && !dialog;
    const stockHome = link('v15-dock-lager', COPY.text0740, 'package', material);
    const inventoryLink = link('v14-mobile-inventory', COPY.text0741, 'clipboard-check');
    const scanActive = !!dialog?.querySelector('#c13-camera');
    const scan = link(mode === 'report' && !inventory ? 'v15-scan-archive' : 'scan-qr', COPY.text1102, 'scan-line', scanActive, scanActive ? 'aria-disabled="true" disabled' : '');
    if (dialog?.querySelector('.v15-functions') && !inventoryArea) {
        dock.innerHTML = stockHome + inventoryLink + scan
            + link('more', COPY.text0742, 'ellipsis', true, 'disabled');
    }
    else if (inventoryArea) {
        const picker = dialog?.querySelector('.c14-placegrid[data-place-intent="count"]');
        const pickingBuilding = picker?.dataset.placeScope === 'all';
        const landing = mode === 'count' && !dialog && root.querySelector('.c14-start');
        const back = landing
            ? link('v14-mobile-inventory', COPY.text0741, 'clipboard-check', true, 'aria-disabled="true" disabled')
            : link('mobile-zurueck', COPY.text0743, 'chevron-left');
        const placeVisible = mode === 'count' && !scanActive &&
            (!!picker || !!root.querySelector('.c14-counthead[data-scope^="place:"]'));
        const places = link('mobile-orte', COPY.text0744, 'map-pin', placeVisible, pickingBuilding ? 'aria-disabled="true" disabled' : '');
        const zaehlblatt = dialog?.querySelector('.inventur-griff');
        const menue = zaehlblatt ? link('more', COPY.text0742, 'ellipsis') : stockHome;
        dock.innerHTML = menue + back + places + scan;
    }
    else if (mode === 'take') {
        dock.innerHTML = stockHome + inventoryLink + scan +
            link('more', COPY.text0742, 'ellipsis', false, COPY.text0745);
    }
    else {
        dock.innerHTML = stockHome + link('mobile-zurueck', COPY.text0743, 'chevron-left') + inventoryLink + scan;
    }
    return dock;
}
export function drawMobileMenu(root, context) {
    root.querySelector('.' + rootDock)?.remove();
    const { mode, activeReport, inventory } = context;
    const count = mode === 'count', report = mode === 'report';
    root.classList.toggle('v15-count-screen', count || report);
    root.classList.toggle('v15-material-screen', mode === 'take');
    const head = root.querySelector('.v5-head');
    if (count || report) {
        head.querySelector('h1').textContent = COPY.text0741;
        const badge = head.querySelector('.v5-mode');
        if (count)
            badge?.remove();
        else if (badge)
            badge.textContent = inventory?.id === activeReport ? COPY.text0746 : COPY.text0747;
        head.querySelector('[data-act="more"]')?.setAttribute('aria-label', COPY.text0748);
    }
    root.append(makeDock(root, context, null));
}
export function drawDialogDock(root, dialog, context) {
    if (context.mode !== 'count' && context.mode !== 'report' && !dialog.querySelector('.v15-functions'))
        return;
    dialog.append(makeDock(root, context, dialog));
}
