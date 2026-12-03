"use client";

import { useState } from "react";
import { formatEuro } from "@/lib/domain/formatEuro";
import { Dialog, Hinweis, Zustand } from "@/ui/kr";
import { ORDER_CARD_TEMPLATE_COPY as COPY } from "@/ui/ordersCopy";
import styles from "./OrderTemplateTools.module.css";

export type OrderTemplateToolsModel = {
  imageCount: number;
  workTime: null | { todayMinutes: number; totalMinutes: number; plannedMinutes: number | null };
  extraWork: null | {
    totalCents: number | null;
    hourlyRateCents: number | null;
    stepMinutes: number | null;
    marginCents: number | null;
    stopCents: number | null;
  };
  quote: null | { id: string; number: string; totalNetCents: number };
};

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return `${hours}:${String(minutes % 60).padStart(2, "0")} h`;
}

export function OrderTemplateTools({
  model,
  onOpenCustomer,
  onOpenPhotos,
  onOpenDocuments,
  onOpenQuote,
}: {
  model: OrderTemplateToolsModel | null;
  onOpenCustomer: () => void;
  onOpenPhotos?: () => void;
  onOpenDocuments?: () => void;
  onOpenQuote?: () => void;
}) {
  const [open, setOpen] = useState<"work-time" | "extra-work" | "record" | null>(null);
  return <>
    <section className={styles.aside} aria-label={COPY.tabs.overview}>
      <div className={styles.images}>
        <p>{COPY.images} · {model?.imageCount ?? 0}</p>
        <button type="button" onClick={onOpenPhotos} disabled={!onOpenPhotos}>{COPY.photo}</button>
      </div>
      <button type="button" className={styles.metric} onClick={() => setOpen("work-time")}>
        <small>{COPY.workTimeToday}</small>
        <b>{model?.workTime ? duration(model.workTime.todayMinutes) : "—"}</b>
      </button>
      <button type="button" className={styles.metric} onClick={() => setOpen("extra-work")}>
        <small>{COPY.extraWork}</small>
        <b>{model?.extraWork?.totalCents == null ? "—" : formatEuro(model.extraWork.totalCents)}</b>
      </button>
      <nav className={styles.links} aria-label={COPY.toCase}>
        <button type="button" onClick={onOpenCustomer}>{COPY.customer}</button>
        <button type="button" onClick={onOpenDocuments} disabled={!onOpenDocuments}>{COPY.paper}</button>
        <button type="button" onClick={onOpenQuote} disabled={!onOpenQuote}>{COPY.quote}</button>
        <button type="button" onClick={() => setOpen("record")}>{COPY.record}</button>
      </nav>
    </section>
    {open === "work-time" ? <Dialog titel={COPY.workTimeTitle} icon="clock" groesse="schmal" onSchliessen={() => setOpen(null)}>
      {model?.workTime ? <p>{COPY.workTimeToday} · {duration(model.workTime.todayMinutes)} · {COPY.workTimeTotal(duration(model.workTime.totalMinutes),model.workTime.plannedMinutes == null ? null : duration(model.workTime.plannedMinutes))}</p> : <Zustand art="leer" text={COPY.unavailable} />}
    </Dialog> : null}
    {open === "extra-work" ? <Dialog titel={COPY.extraWorkTitle} icon="clock" groesse="schmal" onSchliessen={() => setOpen(null)}>
      {model?.extraWork ? <div className="kr-stapel"><strong>{model.extraWork.totalCents == null ? "—" : formatEuro(model.extraWork.totalCents)}</strong><p>{COPY.extraWorkCurrent}</p>{model.extraWork.totalCents === 0 ? <Hinweis>{COPY.noExtraWork}</Hinweis> : null}</div> : <Zustand art="leer" text={COPY.unavailable} />}
    </Dialog> : null}
    {open === "record" ? <Dialog titel={COPY.record} icon="file" groesse="breit" onSchliessen={() => setOpen(null)}><Zustand art="laedt" text={COPY.loading} /></Dialog> : null}
  </>;
}
