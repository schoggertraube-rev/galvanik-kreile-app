import { OFFLINE_ITEM_FINISHED_COPY } from './offlineCopy';
import {LEGACY_ACTION_ACCESS_COPY} from './allgemeinCopy';
export const ORDER_TEMPLATE_COPY={
 listTitle:'Aufträge und Kunden',legacyListTitle:'Aufträge',planningTitle:'Planung',
 planningSuggestions:'Planungsvorschläge',orderView:'Auftragsansicht',orderFilter:'Aufträge filtern',
 list:'Liste',week:'Woche',month:'Monat',all:'Alle',working:'In Arbeit',accepted:'Angenommen',finished:'Fertig',
 customerCard:'Kundenkarte',photo:'Foto',open:'Öffnen',
 ordersFor:(customer:string)=>`Aufträge · ${customer}`,
 orderGroup:(number:string)=>`Auftrag ${number}`,
 searchPlaceholder:'Auftrag, Kunde, Teil oder Oberfläche',
 bundle:(surface:string,count:number)=>`${surface}-Lauf starten · ${count} Aufträge zusammen bearbeiten`,
 emptySuggestion:'Keine weiteren Planungsvorschläge aus dem aktuellen Auftragsstand.',
} as const;
export const ORDER_CARD_TEMPLATE_COPY={
 handy: {
   karte: "Auftragskarte", positionen: "Positionen", uebernehmen: "Übernehmen", fotoHinzufuegen: "+ Foto",
   positionsnummer: (nummer: number, anzahl: number) => `Position ${nummer} von ${anzahl}`,
   keineTeileGemeldet: "Noch keine Teile gemeldet", ergebnis: "Ergebnis", genaueMenge: "Menge genau eingeben",
   offenePositionWaehlen: "Offene Position wählen", dauer: "Dauer",
   rahmenUndStopp: (rahmen: string, stopp: string) => `KV-Rahmen ${rahmen} · Stopp ${stopp}`,
   mitEntwurf: "mit Entwurf", gebucht: "gebucht", ohneKv: "Kein KV mit diesem Auftrag verknüpft.",
   zeitGebucht: (minuten:number) => `${minuten} Min. Mehrarbeit gebucht.`,
   minutenBereich: (maximum:number) => `0 – ${maximum} Min.`,
   buchungNachladen: "Der Server hat die Buchung bestätigt. Bitte den Auftragsstand erneut laden.",
   ohneGrenzen: "Die KV-Grenzen sind nicht verfügbar.", ueberRahmen: "Über dem KV-Rahmen", stoppErreicht: "Stoppgrenze erreicht",
   fotos: "Teilefotos", leereGalerie: "Zu dieser Position fehlt das Foto.", kamera: "Kamera", aufnehmen: "Foto aufnehmen",
   speicher: "Vom Handy auswählen", nativeKamera: "Handykamera öffnen", fotoSpeichern: "Foto wird gespeichert …",
   kameraLaden: "Kamera wird geöffnet …", kameraFehlt: "Kamera nicht verfügbar. Öffne die Handykamera oder wähle Bilder vom Handy.",
   gesichert: (anzahl:number) => anzahl === 1 ? "1 Foto gespeichert" : `${anzahl} Fotos gespeichert`,
   fotoFehler: "Foto konnte nicht gespeichert werden.", fotoFormat: "Bitte JPG, PNG oder WebP bis 12 MB auswählen.",
   fotoAnzahl: (index:number,anzahl:number) => `Bild ${index} von ${anzahl}`,
   bildZurueck: "Vorheriges Foto", bildWeiter: "Nächstes Foto", erneutSichern: "Erneut speichern", fotosAnsehen: "Zur Galerie",
   melden: "Melden", az: "AZ", werkzeuge: "Werkzeuge", zurueck: "Zurück", zusage: "Zusage", oberflaeche: "Oberfläche",
   position: "Position auswählen", fertig: "Fertig gemeldet", offen: "offen", auftragsstatus: "Galvanik",
   ohnePositionen: "Für diesen Auftrag sind noch keine Positionen erfasst.", keineGutmeldung: "Noch keine Gutmeldung", gut: "gut", stueckzahl: "Stückzahl", menge: "Menge",
   genau: "Genau", gesamt: "gesamt", minutenBuchen: (minuten: number) => `${minuten} Min. buchen`,
   material: "Material hinzubuchen", nachladen: "Erneut laden", positionFertig: (name: string) => `${name} fertig melden`,
   offenePositionen: (anzahl: number) => `${anzahl} ${anzahl === 1 ? "Position" : "Positionen"} offen`,
 },
 positionCount:(n:number)=>n===1?'Position':'Positionen', editDate:'Termin ändern', progress:'Auftragsfortschritt',
 showPaper:'Durchlaufpapier zeigen', paperContext:'Ware da – Position und Durchlaufpapier ansehen',
 quoteContext:'Anfrage ansehen – im KV-Blatt', noPartPhoto:'Kein Teilefoto', addPartPhoto:'Foto hinzufügen',
 positionReport:{
   good:'Gut', returned:'Rückgabe', quantityProgress:(total:number, reported:number)=>`${total} Stück · ${reported} schon gemeldet`,
   quantityReadFailed:'Die Teilmengen konnten nicht geladen werden.',
   status:'Fertig',completed:'Ja',pending:'Offen',rework:'Nacharbeit',unavailable:'Keine Teilmeldung verfügbar',scrap:'Ausschuss',
   editScrap:(name:string)=>`Ausschuss für ${name} melden`,pieces:'Gesamtstückzahl',scrapPieces:'Ausschuss in Stück',reason:'Grund',cancel:'Abbrechen',save:'Ausschuss melden',
   setScrap:(name:string)=>`${name}: Ausschuss einstellen`, increaseScrap:(name:string)=>`${name}: Ausschuss erhöhen`, decreaseScrap:(name:string)=>`${name}: Ausschuss verringern`,
   setGood:(name:string)=>`${name}: Gutmenge einstellen`, increaseGood:(name:string)=>`${name}: Gutmenge erhöhen`, decreaseGood:(name:string)=>`${name}: Gutmenge verringern`,
   setRework:(name:string)=>`${name}: Nacharbeit einstellen`, increaseRework:(name:string)=>`${name}: Nacharbeit erhöhen`, decreaseRework:(name:string)=>`${name}: Nacharbeit verringern`,
   submitQuantities:(gut:number,nacharbeit:number,ausschuss:number)=>[
     gut ? `${gut} gut` : null, nacharbeit ? `${nacharbeit} in Nacharbeit` : null,
     ausschuss ? `${ausschuss} als Ausschuss` : null,
   ].filter(Boolean).join(', ')+' melden',
   quantityOverflow:(offen:number)=>`Noch ${offen} Stück offen.`,
   quantitySaving:'Teilmeldung wird gespeichert.',
   quantityQueued:'Teilmeldung auf diesem Gerät vorgemerkt.',
   quantitySaved:'Teilmeldung gespeichert.',
   quantityReverseSaved:'Teilmeldung zurückgenommen.',
   quantityReadback:'Lade den Auftrag erneut, um die Teilmeldung zu bestätigen.',
   correct:'Stand korrigieren', correctTitle:'Welche Teilmeldung willst du zurücknehmen?',
   reverse:'Teilmeldung zurücknehmen', selectReport:'Teilmeldung auswählen',
   reopen:'Position wieder öffnen',finish:'Position fertig melden',reopenAccessible:'Teil wieder öffnen',finishAccessible:'Teil fertig melden',
 },
 materialBooking:{
   unknownStock:'Bestand unbekannt',emptyStock:'Leer',lowStock:'Knapp',availableStock:'Verfügbar',
   forExtra:(number:string)=>`${number} · Mehrarbeit`, saveExtra:'Speichere die Mehrarbeit, um ihr eine Materialentnahme zuzuordnen.',
   retry:'Erneut laden', loading:'Material wird geladen.',empty:'Keine Lagerartikel erfasst.',location:'Entnahmeort',chooseLocation:'Ort wählen',
   quantity:(unit:string)=>`Menge · ${unit}`,pricing:'Abrechnung',choosePricing:'Abrechnung wählen',included:'Im Preis enthalten',extra:'Zusätzlich berechnen',
   book:'Am Auftrag buchen',journal:'Buchungen',emptyJournal:'Noch keine Materialbuchung an diesem Auftrag.',
 },
 tabs:{overview:'Überblick',positions:'Positionen',material:'Material',history:'Verlauf'},
 showImage:(part:string)=>`Bild ${part} groß ansehen`,addPhoto:(part:string)=>`Foto zu ${part} hinzufügen`,
 takePhoto:(part:string)=>`Foto zu ${part} aufnehmen`,
 finishParts:'Teile fertig melden',legacyParts:'Teile',images:'Bilder',photo:'Foto',workTimeToday:'Arbeitszeit heute',extraWork:'Mehrarbeit',
 customer:'Kundenkarte öffnen',paper:'Durchlaufpapier',quote:'KV ansehen',record:'Vorgangsakte',more:'Mehr',moreTitle:'Mehr zum Auftrag',
 workTimeTitle:'Arbeitszeit für heute eintragen',workTimeNow:'Arbeitszeit sofort buchen',otherDuration:'Andere Dauer',exact:'Genau einstellen',
 workTimeFor:(customer:string,title:string)=>`${customer} · ${title}`,
 workTimeSaved:'Arbeitszeit wurde gebucht.',workTimeError:'Arbeitszeit konnte nicht gebucht werden.',
 minuteShort:(minutes:number)=>`${minutes} Min.`,hourShort:(hours:number)=>`${hours} Std.`,
 extraWorkTitle:'Mehrarbeit',extraWorkCurrent:'Mehrarbeit bisher',quoteMargin:'Spielraum',quoteStop:'Stopp',
 extraWorkFor:(customer:string,title:string,quote:string|null)=>`${customer} · ${title}${quote?` · KV ${quote}`:''}`,
 extraWorkActivity:'Tätigkeit',extraWorkPart:'Position',extraWorkSave:'Mehrarbeit buchen',extraWorkError:'Mehrarbeit konnte nicht gebucht werden.',
 extraWorkRequest:(amount:string,customer:string)=>`Mehrarbeit über ${amount} bei ${customer} anfragen`,
 extraWorkReply:{
   title:'Telefonische Kundenantwort', positions:'Betroffene Mehrarbeit', amount:'Freigegebener Nettobetrag in Euro',
   confirmation:'Antwort festhalten', save:'Antwort speichern', saved:'Antwort gespeichert.',
   noPositions:'Keine gebuchte Mehrarbeit für diesen Auftrag verfügbar.', decline:'Bei einer Ablehnung 0 € eintragen.',
 },
 hourlyRateMissing:'Stundensatz fehlt.',
 noExtraWork:'Noch keine Mehrarbeit.',stepMinutes:(minutes:number)=>`je ${minutes} Min.`,materialBook:'Zusatzmaterial buchen',
 materialMissing:'Material nicht hinterlegt',extraWorkCount:(count:number)=>`${count} Mehrarbeit`,
 workTimeTotal:(total:string,planned:string|null)=>`gesamt ${total}${planned===null?'':` von ${planned} laut KV`}`,
 recordDocuments:'Unterlagen & Verweise',recordHistory:'Historie',recordEmpty:'Im Vorgang sind noch keine Ereignisse protokolliert.',
 recordSourceMissing:(source:string)=>`${source} ist gerade nicht lesbar · die übrigen Unterlagen siehst du.`,
 toCase:'Zum Vorgang',close:'Schließen',loading:'Wird geladen.',unavailable:'Der aktuelle Stand konnte nicht geladen werden.',
} as const;
export const ORDER_TERMINAL_COPY={dateLocked:'Der Auftrag wurde bereits herausgegeben. Du kannst den Liefertermin nicht mehr ändern.'} as const;
export const ORDER_TERM_COPY = {
  deliveryDate: "Liefertermin",
  missingLeadTime: (leistung: string) => `Durchlaufzeit für ${leistung} fehlt`,
  label: "Termin",
  danger: (number: string | null) => `Termin ${number ?? "Auftragsnummer fehlt"} in Gefahr`,
  settings: {
    betriebsruhe: "die Betriebsruhe",
    terminschwelle: "die Terminschwelle",
    both: "die Betriebsruhe und die Terminschwelle",
  },
  settingsMissing: (einstellung: string) => `Die Terminbewertung fehlt. Hinterlege ${einstellung} in den Firmeneinstellungen.`,
  notRecorded: "Nicht erfasst",
  status: {
    ueberfaellig: "Kritisch / Überfällig",
    knapp: "Gefährdet",
    im_plan: "Im Plan",
    unbekannt: "Termin nicht erfasst",
  },
  blocked: {statusText:"Wartet auf Freigabe", dueLabel:"Wartet auf", dueValue:"Freigabe"},
  dueToday: "Heute fällig",
  dueTomorrow: "Morgen fällig",
  dueIn: (tage: number) => `Fällig in ${tage} ${tage===1?'Arbeitstag':'Arbeitstagen'}`,
  overdueSince: (tage: number) => `Überfällig seit ${tage} ${tage===1?'Arbeitstag':'Arbeitstagen'}`,
} as const;
export const QUOTE_CANCELLED_ORDER_COPY={title:'Auftrag zurückgenommen',explanation:'Dieser Auftrag ist storniert. Er bleibt mit seinem Rücknahmegrund im Verlauf erhalten.',customer:'Kundenkarte öffnen',quote:(number:string|null)=>number?number+' öffnen':'KV öffnen',reason:'Grund',actor:'Zurückgenommen von'};
export const ORDER_HANDOVER_COPY={
 permission:LEGACY_ACTION_ACCESS_COPY.forbidden,invalid:'Diese Übergabeart passt nicht zum Auftrag. Wähle Abholen oder Versand.',missing:'Wähle Abholen oder Versand für diesen Auftrag.',
 conflict:'Der Auftrag wurde inzwischen geändert. Lade den aktuellen Stand und wähle die Übergabe erneut.',unavailable:'Die Übergabeart ist noch nicht gespeichert. Versuch es gleich noch einmal – deine Auswahl bleibt stehen.',
 manualChanged:(number:string,mode:'pickup'|'shipping')=>mode==='pickup'?`${number} wird jetzt abgeholt.`:`${number} geht jetzt in den Versand.`,
 chooseOrder:"Wähle den Auftrag zu dieser Mail",choose:(number:string)=>"Übergabe für "+number+" übernehmen",
 mode:(mode:'pickup'|'shipping')=>mode==='pickup'?'Abholen':'Versand',
 label:(mode:'pickup'|'shipping'|null|undefined,service:string|null|undefined,error?:string)=>mode==='pickup'?'Abholen':mode==='shipping'?'Versand · '+(service??error??'Versanddienst fehlt'):'Übergabeart fehlt',
 original:'Original-Mail ansehen',task:'Rückruf-Aufgabe öffnen',completed:'Rückruf erledigt',taskUnavailable:'Rückruf-Aufgabe ist für diesen Login nicht verfügbar.',targetUnavailable:'Der gespeicherte Bezug konnte nicht geöffnet werden.',
 changed:(number:string,mode:'pickup'|'shipping',sender:string,at:string)=>'Du übernimmst '+(mode==='pickup'?'Abholen':'Versand')+' für '+number+' · so hat es '+sender+' am '+new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin'}).format(new Date(at))+' geschrieben.',
 call:(customer:string,phone:string|null)=>{
  const phoneValue=phone===null?'Telefon fehlt':phone.length>80?phone.slice(0,79)+'…':phone;
  const limit=Math.min(55,120-'Ruf '.length-' an: '.length-phoneValue.length);
  const name=customer.length>limit?customer.slice(0,limit-1)+'…':customer;
  return 'Ruf '+name+' an: '+phoneValue;
 },
 late:(number:string,customer:string,phone:string|null,carrier:string|null,mode:'pickup'|'shipping',label:boolean,passed:boolean)=>number+' · '+(passed?'Ware ist bereits übergeben':label?'Versandetikett ist bereits erstellt':'Paket ist bereits beim '+(carrier??'Versanddienst · Name fehlt'))+' · '+customer+' wollte '+(mode==='pickup'?'abholen':'Versand')+'. Ruf '+customer+' an: '+(phone??'Telefon fehlt')+'.',
};
export const ORDER_ITEM_PHOTO_COPY={required:'Nimm für jedes Teil ein Foto auf, bevor Du den Auftrag fertig meldest.'} as const;
export const ORDER_CONTENT_COPY = {
  catalogMissing: 'Diese Katalogleistung gibt es nicht mehr · wähl eine aus der Liste.',
  catalogInactive: (name:string)=>`Die Katalogleistung ${name} ist nicht mehr aktiv · wähl eine andere.`,
  invoiceAlreadyIssued: (nummer: string) => `Rechnung ${nummer} ist schon ausgestellt. Korrigiere zuerst die Rechnung.`,
  mehrarbeitNachFertig: 'Der Auftrag ist schon fertig gemeldet – öffne ihn wieder, dann kannst du die Mehrarbeit ändern.',
  extraWorkApprovalUnavailable: "Die Zusage zur Mehrarbeit konnte nicht gespeichert werden. Versuche es erneut.",
  extraWorkApprovalRetry: "Erneut versuchen",
  extraWorkApprovalConflict: "Der Auftrag wurde inzwischen geändert. Bitte neu öffnen.",
  extraWorkApprovalReopen: "Auftrag neu öffnen",
  extraWorkApprovalForbidden: "Dafür fehlt dir das Recht. Bitte das Büro um Freigabe.",
  extraWorkApprovalNotFound: "Diesen Auftrag gibt es nicht mehr.",
  extraWorkApprovalOpenList: "Auftragsliste öffnen",
  workTimeChanged: "Die Arbeitszeit wurde inzwischen schon korrigiert. Lade die Buchungen neu.",
};
export const ORDER_ITEM_COMPLETION_COPY = {
  quantityHistory: 'Für diese Position gibt es Teilmeldungen. Ändere den Stand über die Mengenmeldung.',
  quantityTerms: 'Menge und Einheit sind durch Teilmeldungen belegt.',
  quantityInvoice: (nummer: string) => `Korrigiere zuerst Rechnung ${nummer} über den Rechnungskorrekturweg.`,
  quantityReported: 'Teilmengen gemeldet',
  quantityMissing: 'Diese Teilmeldung ist bereits zurückgenommen oder gehört zu einer anderen Position.',
  quantityReversed: (gut: number) => gut > 0 ? `Teilmeldung zurückgenommen · Gutmenge ${gut} auf 0` : 'Teilmeldung zurückgenommen',
  quantityOpen: 'Melde zuerst die offenen Stücke der Positionen.',
  alreadyChanged: 'Der Teilstatus hat sich bereits geändert. Öffne den Auftrag erneut.',
  forbidden: 'Diese Rolle darf den Teilstatus nicht ändern.',
  invalid: 'Teilstatus ist ungültig.',
  notInGalvanik: (name: string) => `Teil ${name} ist nicht in der Galvanik – übergib den Auftrag zuerst mit „In Galvanik“.`,
};
export const ORDER_SCRAP_COPY = {
  allParts: "Alle Teile sind Ausschuss. Leg in der Auftragskarte fest, ob du reklamierst oder nacharbeitest.",
  task: "Alle Teile Ausschuss – Reklamation oder Nacharbeit festlegen",
  conflict: "Die Ausschuss-Aufgabe gehört zu einem anderen Auftrag. Lade die Auftragskarte neu.",
} as const;
/** PL11.11.17:05: shared wording for conflicting request identities. */
export const ORDER_REQUEST_COPY={intentConflict:"Anfragekennung wurde bereits anders verwendet."} as const;
export const ORDER_STATION_COPY:Readonly<Record<string,string>>={wareneingang:'Angenommen',angenommen:'Angenommen',galvanik:'In Galvanik',fertig:'Fertig',raus:'Raus / abgeholt',abgeholt:'Raus / abgeholt',versendet:'Raus / abgeholt',unknown:'Station nicht erfasst'};
export const ORDER_BUENDEL_LAUF_COPY = {
  started: (oberflaeche: string) => `${oberflaeche}-Lauf gestartet`,
  completed: (oberflaeche: string) => `${oberflaeche}-Lauf abgeschlossen`,
  cancelled: (oberflaeche: string) => `${oberflaeche}-Lauf abgebrochen – die Teile sind wieder frei.`,
  itemOccupied: "Wähle ein anderes Teil. Dieses Teil gehört bereits zu einem offenen Bündel-Lauf.",
  selectionUnavailable: "Lade die Werkstatt neu. Mindestens ein Teil des Bündel-Laufs ist nicht mehr offen.",
  itemsNoLongerOpen: (auftraege: string) => `Teile aus ${auftraege} sind nicht mehr offen – der Lauf schließt ohne sie ab.`,
  noOpenParts: "Keine offenen Teile mehr – brich den Lauf ab oder buche die Zeit am Auftrag.",
  notInGalvanik: (nummer: string) => `Auftrag ${nummer} ist noch nicht in der Galvanik – übergib ihn zuerst mit „In Galvanik“.`,
  runNotFound: "Wähle den Lauf erneut in der Werkstatt. Dieser Bündel-Lauf wurde nicht gefunden.",
} as const;

export const ORDER_CARD_NETWORK_COPY = {
  notSent: OFFLINE_ITEM_FINISHED_COPY.networkRequired,
  unknown: "Ergebnis unklar",
} as const;

export const ORDER_CARD_PHOTO_COPY = {
  galerie: "Fotogalerie",
  ansehen: "Foto ansehen",
  laedt: "Foto wird geladen …",
  nichtVerfuegbar: "Foto ist derzeit nicht verfügbar.",
  neuLaden: "Erneut laden",
  vorher: "Vorheriges Foto",
  nachher: "Nächstes Foto",
  zaehler: (position: number, anzahl: number) => `${position} von ${anzahl}`,
  original: "Originaldatei öffnen",
  vergroessern: (titel: string) => `${titel} vergrößern`,
  uploadAusstehend: "Upload ausstehend",
  wartetAufNetz: "Foto wartet auf Netz – wird gesendet, sobald du online bist",
  erneutWaehlen: "Datei erneut wählen",
  ersetzt: "Altes Foto ist ersetzt – nichts zu tun",
} as const;
