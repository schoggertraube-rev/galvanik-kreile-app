import {ORDER_REQUEST_COPY} from './ordersCopy';
export const CUSTOMER_LOOKUP_COPY={invalidId:'Gib eine gültige Kundenkennung an.',invalidQuery:'Gib einen Suchbegriff als Text ein.'} as const;
export const CUSTOMER_METRICS_COPY={classificationMissing:'Grenzen für die Einstufung eintragen'} as const;
export const CUSTOMER_TEMPLATE_COPY={
  title:'Aufträge und Kunden',
  register:'Register',
  orders:(count:number)=>`Aufträge · ${count}`,
  customers:(count:number)=>`Kunden · ${count}`,
  quotes:(count:number)=>`KVs · ${count}`,
  search:'Name, Teil oder Nummer suchen',
  customerActions:(name:string)=>`Aktionen für ${name}`,
  payment:(value:string|null|undefined)=>value==='vorkasse'?'Vorkasse per Überweisung':value==='rechnung'?'Rechnung auf Ziel':value==='bar'?'bar bei Abholung':null,
  inHouse:(count:number)=>count===1?'1 im Haus':`${count} im Haus`,
} as const;
export const CUSTOMER_CARD_TEMPLATE_COPY={
  title:(name:string)=>`Kundenkarte ${name}`,
  customer:(name:string)=>`Kunde ${name}`,
  caseFile:'Vorgangsakte',close:'Schließen',summary:'Kundenstand',
  ordersInHouse:(count:number)=>count===1?'Auftrag im Haus':'Aufträge im Haus',
  invoiceOpen:'Rechnung offen',noInvoiceOpen:'Keine Rechnung offen',
  agreements:'gültige Absprachen',detailsMissing:'Angaben fehlen',detailsComplete:'Angaben vollständig',
  register:'Kundenregister',overview:'Überblick',payments:'Zahlung & Rechnungen',masterData:'Absprachen & Stammdaten',history:'Verlauf',
  behaviorNote:'Verhaltenshinweis',replyDraft:'Antwortentwurf öffnen',prepaymentOnly:'Nur gegen Vorkasse',
  acceptedPickupPrepayment:'Auftrag angenommen: Abholung, Vorkasse per Überweisung.',
} as const;
export const CUSTOMER_EDIT_COPY = {
  "customer.agreements_conflict": "Die Absprachen wurden inzwischen geändert. Wenn du den aktuellen Stand lädst, ersetzt er deine Änderungen an den Absprachen.",
  kundeUnsicher: "Ich weiß nicht sicher, ob gespeichert wurde – tipp noch einmal auf Speichern; doppelt wird nichts gespeichert.",
  kundeNichtGespeichert: "Nicht gespeichert · Eingaben sind noch da",
  kundeErneutSpeichern: "Erneut speichern",
  kundeFeldGeaendert: (felder: readonly string[]) => `${felder.join(", ")} wurde inzwischen geändert – ich zeige dir den neuen Stand. Trag deinen Wert noch einmal ein, wenn er gelten soll.`,
} as const;
/** S05K A11: existing invoice-terms messages, corrected UTF-8 in one text source. */
export const CUSTOMER_INVOICE_TERMS_COPY={
 invalid:"Zahlungsziel oder Skonto ist ungültig.",
 forbidden:"Rechnung auf Ziel darf nur mit dem Recht Zahlungen & Mahnungen freigeschaltet werden.",
 notFound:"Kunde ist nicht verfügbar.",
 conflict:ORDER_REQUEST_COPY.intentConflict,
 incomplete:"Rechnung auf Ziel braucht vollständige Kundendaten.",
 unavailable:"Rechnung auf Ziel konnte nicht sicher freigeschaltet werden."
} as const;
