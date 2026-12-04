"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useOverlayStore } from "@/lib/overlayStore";
import type { SearchHit } from "@/modules/suche/public";
import { Icon } from "@/ui/kr";
import { GlasDialog } from "@/ui/kr/design-final/GlasDialog";
import {ORDER_SCANNER_COPY} from '@/ui/situationCatalog';
import styles from "./OrderScannerDialog.module.css";

type DetectedCode = { rawValue?: string };
type NativeBarcodeDetector = { detect: (source: ImageBitmapSource) => Promise<DetectedCode[]> };
type NativeBarcodeDetectorConstructor = new (options?: { formats?: string[] }) => NativeBarcodeDetector;

function orderReference(value: string): { id?: string; query?: string } | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^KREILE:/i.test(trimmed)) return { query: trimmed.slice(trimmed.indexOf(":") + 1).trim() };
  if (URL.canParse(trimmed, window.location.origin)) {
    const url = new URL(trimmed, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    const match = url.pathname.match(/^\/orders\/([^/]+)\/?$/);
    if (match) return { id: decodeURIComponent(match[1]) };
  }
  return { query: trimmed };
}

export function OrderScannerButton({ onClick }: { onClick: (opener: HTMLButtonElement) => void }) {
  return <button type="button" className={styles.trigger} aria-label={ORDER_SCANNER_COPY.title} onClick={event => onClick(event.currentTarget)}><Icon name="scan" /></button>;
}

export function OrderScannerDialog({ open, opener, onOpenChange }: { open: boolean; opener: HTMLElement | null; onOpenChange: (open: boolean) => void }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const scanning = useRef(false);
  const [cameraState, setCameraState] = useState<"loading" | "ready" | "unavailable" | "denied">("loading");
  const [manual, setManual] = useState("");
  const [message, setMessage] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const openOrder = useOverlayStore(state => state.openOrder);

  const stop = useCallback(() => {
    scanning.current = false;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);

  const close = useCallback(() => { stop();setCameraState("loading");setMessage("");setHits([]);setManual("");onOpenChange(false); }, [onOpenChange, stop]);

  const resolve = useCallback(async (raw: string) => {
    const reference = orderReference(raw);
    if (!reference) { setMessage(ORDER_SCANNER_COPY.invalid); return; }
    if (reference.id) { close(); openOrder(reference.id); return; }
    if (!reference.query) { setMessage(ORDER_SCANNER_COPY.numberMissing); return; }
    setBusy(true); setMessage(""); setHits([]);
    try {
      const {searchTenantAction}=await import("@/app/actions/search.actions");
      const result = await searchTenantAction(reference.query);
      if (result.code !== "OK") { setMessage(result.message); return; }
      const orders = result.hits.filter(hit => hit.type === "ORDER");
      const exact = orders.filter(hit => hit.matchValue.localeCompare(reference.query!, "de-DE", { sensitivity: "base" }) === 0);
      const choices = exact.length ? exact : orders;
      if (choices.length === 1) { close(); openOrder(choices[0].id); return; }
      setHits(choices);
      setMessage(choices.length ? ORDER_SCANNER_COPY.multiple : ORDER_SCANNER_COPY.empty);
    } catch {
      setMessage(ORDER_SCANNER_COPY.readFailed);
    } finally { setBusy(false); }
  }, [close, openOrder]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let timer = 0;
    const Detector = (window as typeof window & { BarcodeDetector?: NativeBarcodeDetectorConstructor }).BarcodeDetector;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia || !Detector) { if (active) setCameraState("unavailable"); return; }
      try {
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (!active) { media.getTracks().forEach(track => track.stop()); return; }
        stream.current = media;
        if (video.current) { video.current.srcObject = media; await video.current.play(); }
        setCameraState("ready");
        const detector = new Detector({ formats: ["qr_code"] });
        scanning.current = true;
        const read = async () => {
          if (!active || !scanning.current || !video.current) return;
          try {
            const codes = await detector.detect(video.current);
            const value = codes.find(code => code.rawValue)?.rawValue;
            if (value) { scanning.current = false; await resolve(value); return; }
          } catch { scanning.current=false;setCameraState("unavailable");setMessage(ORDER_SCANNER_COPY.frameFailed);return; }
          timer = window.setTimeout(() => void read(), 350);
        };
        void read();
      } catch (error) {
        if (active) setCameraState(error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "unavailable");
      }
    }
    void start();
    return () => { active = false; window.clearTimeout(timer); stop(); };
  }, [open, resolve, stop]);

  return <div className={styles.scope}><GlasDialog offen={open} oeffner={opener} titel={ORDER_SCANNER_COPY.title}
    beschreibung={ORDER_SCANNER_COPY.description} ansicht="fenster" groesse="normal"
    dataSpecId="scanner" schliessenText={ORDER_SCANNER_COPY.close} schliessenSymbol={<Icon name="x" />} onSchliessen={close}>
    <div className={styles.content}>
      <div className={styles.finder} data-camera-state={cameraState}>
        <video ref={video} autoPlay playsInline muted aria-label={ORDER_SCANNER_COPY.cameraLabel} />
        <span className={styles.frame} aria-hidden="true"><i /></span>
        {cameraState === "loading" ? <p>{ORDER_SCANNER_COPY.loading}</p> : null}
        {cameraState === "denied" ? <p>{ORDER_SCANNER_COPY.denied}</p> : null}
        {cameraState === "unavailable" ? <p>{ORDER_SCANNER_COPY.unavailable}</p> : null}
      </div>
      <form className={styles.manual} onSubmit={event => { event.preventDefault(); void resolve(manual); }}>
        <label htmlFor="order-scan-manual">{ORDER_SCANNER_COPY.field}</label>
        <div><input id="order-scan-manual" value={manual} onChange={event => setManual(event.target.value)} autoComplete="off" />
          <button type="submit" disabled={busy || !manual.trim()}>{busy ? ORDER_SCANNER_COPY.reading : ORDER_SCANNER_COPY.open}</button></div>
      </form>
      {message ? <p className={styles.message} role="status">{message}</p> : null}
      {hits.length ? <div className={styles.hits}>{hits.map(hit => <button key={hit.id} type="button" onClick={() => { close(); openOrder(hit.id); }}><b>{hit.title}</b><span>{hit.context}</span></button>)}</div> : null}
    </div>
  </GlasDialog></div>;
}
