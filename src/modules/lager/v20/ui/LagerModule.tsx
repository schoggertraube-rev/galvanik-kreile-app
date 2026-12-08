'use client';
import { LAGER_OBERFLAECHE_COPY as COPY } from "../../../../ui/lagerOberflaecheCopy";
import { useEffect, useRef, useState } from 'react';
import type { Entry, LagerPort, Runtime, LagerHandle } from '../port';
import { mountLager } from './mount.js';
import './material.css';
import './function-menu.css';
import './mobile-menu.css';
import './native-count.css';
import './responsive-innen.css';
import './place.css';
import './workspace.css';
import './menu-surfaces.css';
import './secondary-menu.css';
import './inventur-entry.css';
import './entry-management.css';
import './article-locations.css';
import './dialog-focus.css';
export interface LagerModuleProps {
    port: LagerPort;
    runtime: Runtime;
    entry?: Entry;
    onReady?: (handle: LagerHandle) => void;
}
export function LagerModule({ port, runtime, entry, onReady }: LagerModuleProps) {
    const ref = useRef<HTMLDivElement>(null);
    const handle = useRef<LagerHandle | null>(null);
    const latest = useRef({ entry, onReady });
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        latest.current = { entry, onReady };
    }, [entry, onReady]);

    useEffect(() => {
        const node = ref.current;
        if (!node) return;
        let cancelled = false;
        const initialEntry = latest.current.entry;

        void mountLager(node, port, runtime, initialEntry).then(async (mounted) => {
            if (cancelled) {
                mounted.destroy();
                return;
            }

            handle.current = mounted;
            const current = latest.current.entry;
            if (current && current !== initialEntry) await mounted.open(current);
            if (!cancelled) {
                setError(null);
                latest.current.onReady?.(mounted);
            }
        }).catch(() => {
            if (!cancelled) setError(COPY.text0227);
        });

        return () => {
            cancelled = true;
            handle.current?.destroy();
            handle.current = null;
        };
    }, [port, runtime]);

    useEffect(() => {
        const mounted = handle.current;
        if (!mounted || !entry) return;
        let cancelled = false;
        void mounted.open(entry).then(
            () => { if (!cancelled) setError(null); },
            () => { if (!cancelled) setError(COPY.text0228); },
        );
        return () => { cancelled = true; };
    }, [entry]);

    return <div className="lager-module"><div ref={ref} />{error ? <p role="alert">{error}</p> : null}</div>;
}
