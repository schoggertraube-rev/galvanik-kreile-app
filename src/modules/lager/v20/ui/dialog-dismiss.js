// A native dialog dispatches clicks on its backdrop to the dialog itself.
export function bindBackdropDismiss(dialog, dismiss) {
    let press = null;
    const outside = event => {
        if (!dialog.open || event.target !== dialog) return false;
        const rect = dialog.getBoundingClientRect();
        return event.clientX < rect.left || event.clientX >= rect.right ||
            event.clientY < rect.top || event.clientY >= rect.bottom;
    };
    const begin = event => {
        press = event.isPrimary && event.button === 0 && outside(event)
            ? {id:event.pointerId, x:event.clientX, y:event.clientY} : null;
    };
    const reset = () => { press = null; };
    const move = event => {
        if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x,event.clientY - press.y) > 10) reset();
    };
    const click = event => {
        const tap = press && outside(event) &&
            (event.pointerId == null || event.pointerId === press.id) &&
            Math.hypot(event.clientX - press.x,event.clientY - press.y) <= 10;
        reset();
        if (tap) {
            event.preventDefault();
            dismiss();
        }
    };
    const cancel = event => {
        // Prevent the native default even when the application is still saving.
        event.preventDefault();
        reset();
        dismiss();
    };
    const events = [['pointerdown',begin],['pointermove',move],['pointercancel',reset],
        ['click',click],['close',reset],['cancel',cancel]];
    for (const [type,handler] of events) dialog.addEventListener(type,handler);
    return () => { for (const [type,handler] of events) dialog.removeEventListener(type,handler); };
}
