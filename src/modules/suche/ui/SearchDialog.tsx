"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/ui/kr";
import {
  SEARCH_MIN_QUERY_LENGTH,
  type SearchDialogProps,
  type SearchDialogState,
  type SearchHit,
  type SearchTenantResult,
} from "../server/types";
import styles from "./SearchDialog.module.css";
import {SEARCH_DIALOG_COPY} from '@/ui/sucheCopy';

type PresentedResult = {
  state: SearchDialogState;
  hits: SearchHit[];
  message: string;
  checkedAt: string | null;
  truncated: boolean;
  checkedSources: string[];
};

function stateForResult(result: SearchTenantResult): PresentedResult {
  switch (result.code) {
    case "OK":
      return result.hits.length > 0
        ? { state: "data", hits: result.hits, message: "", checkedAt: result.checkedAt, truncated: result.coverage.truncated, checkedSources: result.checkedSources }
        : { state: "empty", hits: [], message: `Kein Treffer für „${result.query}“ · durchsucht: ${result.checkedSources.join(", ")}.`, checkedAt: result.checkedAt, truncated: false, checkedSources: result.checkedSources };
    case "UNAUTHENTICATED":
    case "FORBIDDEN":
      return { state: "denial", hits: [], message: result.message, checkedAt: null, truncated: false, checkedSources: [] };
    case "CONFLICT":
      return { state: "conflict", hits: [], message: result.message, checkedAt: null, truncated: false, checkedSources: [] };
    case "VALIDATION_ERROR":
    case "UNAVAILABLE":
      return { state: "error", hits: [], message: result.message, checkedAt: null, truncated: false, checkedSources: [] };
  }
}

export function SearchDialog({ open, onOpenChange, search, onSelect, commands, debounceMs = 220 }: SearchDialogProps) {
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSequence = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchDialogState>("idle");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [message, setMessage] = useState("");
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [checkedSources, setCheckedSources] = useState<string[]>([]);
  const [active, setActive] = useState(-1);

  const clearPending = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = null;
  }, []);

  const reset = useCallback(() => {
    requestSequence.current += 1;
    clearPending();
    setQuery("");
    setState("idle");
    setHits([]);
    setMessage("");
    setCheckedAt(null);
    setTruncated(false);
    setCheckedSources([]);
    setActive(-1);
  }, [clearPending]);

  const close = useCallback(() => { reset(); onOpenChange(false); }, [onOpenChange, reset]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const isTyping = target?.matches("input, textarea, select, [contenteditable='true']") ?? false;
      const ctrlK = (event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase("de-DE") === "k";
      const slash = event.key === "/" && !isTyping && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (ctrlK || slash) {
        event.preventDefault();
        if (open) close(); else onOpenChange(true);
        return;
      }
      if (open && event.key === "Escape") { event.preventDefault(); close(); }
    };
    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, [close, onOpenChange, open]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    return () => {
      requestSequence.current += 1;
      clearPending();
    };
  }, [clearPending, open]);

  const runSearch = useCallback(async (term: string) => {
    const sequence = ++requestSequence.current;
    const showResult = (result: SearchTenantResult) => {
      if (sequence !== requestSequence.current) return;
      const next = stateForResult(result);
      setState(next.state);
      setHits(next.hits);
      setMessage(next.message);
      setCheckedAt(next.checkedAt);
      setTruncated(next.truncated);
      setCheckedSources(next.checkedSources);
      setActive(next.hits.length ? 0 : -1);
    };
    try {
      showResult(await search(term, showResult));
    } catch {
      if (sequence !== requestSequence.current) return;
      setState("error");
      setHits([]);
      setMessage("Die internen Bestände konnten nicht sicher durchsucht werden.");
      setCheckedAt(null);
      setTruncated(false);
      setCheckedSources([]);
      setActive(-1);
    }
  }, [search]);

  const changeQuery = useCallback((value: string) => {
    requestSequence.current += 1;
    setQuery(value);
    clearPending();
    const term = value.trim();
    const ready = term.length >= SEARCH_MIN_QUERY_LENGTH;
    setState(ready ? "loading" : "idle");
    setHits([]);
    setMessage("");
    setCheckedAt(null);
    setTruncated(false);
    setCheckedSources([]);
    setActive(-1);
    if (!ready) return;
    debounceRef.current = setTimeout(() => void runSearch(term), debounceMs);
  }, [clearPending, debounceMs, runSearch]);

  const select = useCallback((hit: SearchHit) => { onSelect(hit); close(); }, [close, onSelect]);
  if (!open || typeof document === "undefined") return null;

  const checked = checkedSources.length
    ? `Durchsucht: ${checkedSources.join(", ")}${checkedAt ? ` · ${new Date(checkedAt).toLocaleString("de-DE")}` : ""}`
    : "";
  const commandQuery=query.trim().replace(/^>/,'').trim().toLocaleLowerCase('de-DE');
  const actions=[
    {id:'intake',label:SEARCH_DIALOG_COPY.actions.intake,run:commands?.onNewIntake},
    {id:'goods-out',label:SEARCH_DIALOG_COPY.actions.goodsOut,run:commands?.onGoodsOut},
    {id:'finish',label:SEARCH_DIALOG_COPY.actions.finish,run:commands?.onFinish},
    {id:'extra-work',label:SEARCH_DIALOG_COPY.actions.extraWork,run:commands?.onExtraWork},
    {id:'week',label:SEARCH_DIALOG_COPY.actions.week,run:commands?.onWeek},
  ].filter(action=>action.run&&commandQuery&&action.label.toLocaleLowerCase('de-DE').includes(commandQuery));
  const showPanel = state !== "idle" || hits.length > 0 || actions.length>0;

  return createPortal(<div className={styles.backdrop} onPointerDown={event => {
    if (event.target === event.currentTarget) close();
  }}>
    <div className={styles.dialog} role="dialog" aria-modal="true" aria-label={SEARCH_DIALOG_COPY.aria}>
      <button type="button" className={styles.back} aria-label={SEARCH_DIALOG_COPY.close} onClick={close}><Icon name="back" /></button>
      <label className={styles.inputWrap}>
        <Icon name="search" />
        <input ref={input} className={styles.input} type="search" value={query} aria-label={SEARCH_DIALOG_COPY.inputAria} onChange={event => changeQuery(event.target.value)}
          placeholder={SEARCH_DIALOG_COPY.placeholder} autoComplete="off" autoFocus onKeyDown={event => {
            if (event.key === "ArrowDown" && hits.length) { event.preventDefault(); setActive(value => (value + 1 + hits.length) % hits.length); }
            if (event.key === "ArrowUp" && hits.length) { event.preventDefault(); setActive(value => (value - 1 + hits.length) % hits.length); }
            if (event.key === "Enter" && active >= 0 && hits[active]) { event.preventDefault(); select(hits[active]); }
          }} />
      </label>
      {showPanel ? <section className={styles.resultsPanel} aria-live="polite">
        {state === "loading" ? <p className={styles.state}>{SEARCH_DIALOG_COPY.loading}</p> : null}
        {message ? <p className={`${styles.state} ${state === "denial" || state === "conflict" ? styles.denial : state === "error" ? styles.error : ""}`}>{message}</p> : null}
        {hits.length ? <ul className={styles.results}>{hits.map((hit, index) => <li key={`${hit.type}-${hit.id}`}>
          <button type="button" className={styles.resultButton} data-active={index === active || undefined}
            onPointerMove={() => setActive(index)} onFocus={() => setActive(index)} onClick={() => select(hit)}>
            <span><strong className={styles.resultTitle}>{hit.title}</strong><span className={styles.resultSubtitle}>{hit.subtitle}</span>
              <span className={styles.resultEvidence}>{`Treffer über ${hit.matchLabel}: „${hit.matchValue}“ · ${hit.context}${truncated ? " · Weitere Treffer möglich" : ""}${checked ? ` · ${checked}` : ""}`}</span></span>
            <span className={styles.type}>{hit.type === "ORDER" ? SEARCH_DIALOG_COPY.hitType.order : hit.type === "CUSTOMER" ? SEARCH_DIALOG_COPY.hitType.customer : hit.type === "QUOTE" ? SEARCH_DIALOG_COPY.hitType.quote : hit.type === "INVOICE" ? SEARCH_DIALOG_COPY.hitType.invoice : SEARCH_DIALOG_COPY.hitType.document}</span>
          </button>
        </li>)}{actions.map(action=><li key={action.id}><button type="button" className={styles.resultButton} onClick={()=>{close();action.run?.();}}><span><strong className={styles.resultTitle}>{action.label}</strong></span><span className={styles.type}>{SEARCH_DIALOG_COPY.actionType}</span></button></li>)}</ul> : actions.length?<ul className={styles.results}>{actions.map(action=><li key={action.id}><button type="button" className={styles.resultButton} onClick={()=>{close();action.run?.();}}><span><strong className={styles.resultTitle}>{action.label}</strong></span><span className={styles.type}>{SEARCH_DIALOG_COPY.actionType}</span></button></li>)}</ul>:null}
      </section> : null}
    </div>
  </div>, document.body);
}
