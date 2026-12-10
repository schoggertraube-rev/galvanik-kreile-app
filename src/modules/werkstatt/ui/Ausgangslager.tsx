"use client";

import { useState } from "react";
import { WORKSHOP_OUTPUT_COPY as texte } from "@/ui/situationCatalog";
import { Glasknopf } from "@/ui/kr/design-final";
import type { WorkshopOrderCard, WerkstattViewPorts } from "../server/types";
import styles from "./Ausgangslager.module.css";

const { filters: filter, groups: gruppen } = texte;

function gruppe(auftrag: WorkshopOrderCard): keyof typeof gruppen {
  return auftrag.ausgang?.freigegeben && auftrag.ausgabeFrei === true
    ? auftrag.ausgang.uebergabe ?? "gesperrt"
    : "gesperrt";
}

export function Ausgangslager({ auftraege, ports }: {
  auftraege: readonly WorkshopOrderCard[];
  ports: Pick<WerkstattViewPorts, "onOpenOrder" | "teilefoto">;
}) {
  const [auswahl, setAuswahl] = useState<keyof typeof filter>("alle");
  const versandbereit = auftraege.filter(auftrag => gruppe(auftrag) === "shipping").length;
  const sichtbar = auftraege.filter(auftrag => auswahl === "alle" || auftrag.ausgang?.uebergabe === auswahl);
  return <section className={styles.ausgang} aria-labelledby="ausgangslager-titel">
    <header className={styles.kopf}>
      <h2 id="ausgangslager-titel">{texte.title}</h2>
      <span>{texte.orderCount(auftraege.length)}</span>
    </header>
    <div className={styles.filterleiste}>
      <div className={styles.filterwahl} role="group" aria-label={texte.handover}>
        {(Object.keys(filter) as Array<keyof typeof filter>).map(key => (
          <button key={key} type="button" aria-pressed={auswahl === key} onClick={() => setAuswahl(key)}>
            {filter[key]}
          </button>
        ))}
      </div>
      <button className={styles.versandzahl} type="button" onClick={() => setAuswahl("shipping")}>
        {texte.shippingCount(versandbereit)}
      </button>
    </div>
    {!sichtbar.length && <p role="status">{texte.empty}</p>}
    {(Object.keys(gruppen) as Array<keyof typeof gruppen>).map(key => {
      const auftraegeDerGruppe = sichtbar.filter(auftrag => gruppe(auftrag) === key);
      if (!auftraegeDerGruppe.length) return null;
      return <section key={key} className={styles.stapelgruppe} aria-labelledby={`ausgang-${key}`}>
        <h3 id={`ausgang-${key}`} className={styles.gruppe}>{gruppen[key]}</h3>
        <div className={styles.kartenreihe}>
          {auftraegeDerGruppe.map(auftrag => {
            const art = auftrag.ausgang?.uebergabe;
            const bild = auftrag.foto && ports.teilefoto?.(auftrag.foto);
            return <article key={auftrag.id} className={styles.karte}>
              {art ? <span className={styles.ecklasche} data-art={art}>{filter[art]}</span> : null}
              <button className={styles.kartenkopf} type="button" onClick={() => ports.onOpenOrder(auftrag.id)}>
                <span className={styles.bild}>{bild || texte.noPhoto}</span>
                <span className={styles.ident}><strong>{auftrag.customerName}</strong>{auftrag.orderNumber}</span>
                <span className={styles.titel}>{auftrag.plattenPositionen?.map(position => position.name).join(" · ") || auftrag.itemDescription || auftrag.title}</span>
              </button>
              <div className={styles.daten}>
                {auftrag.surfaceRequested && <span>{auftrag.surfaceRequested}</span>}
                {auftrag.dueValue && <span>{auftrag.dueLabel} {auftrag.dueValue}</span>}
              </div>
              {key === "gesperrt" ? <p className={styles.sperrtext}>
                {auftrag.ausgang?.zahlungOffen ? texte.paymentOpen : !auftrag.ausgang ? texte.unavailable
                  : !art ? texte.handoverMissing : texte.blocked}
              </p> : key === "pickup" ? <Glasknopf className={styles.weiter} text={texte.goodsOut}
                onClick={() => ports.onOpenOrder(auftrag.id, "goods-out")} volleBreite />
                : <Glasknopf text={texte.printPending} disabled volleBreite />}
            </article>;
          })}
        </div>
      </section>;
    })}
  </section>;
}
