/** PL13.11.00:14 immutable invoice VAT display. */
/** Existing evidence-read wording, shared by the original and visibility read. */
export const EVIDENCE_READ_COPY={unavailable:'Nachweise konnten nicht sicher geladen werden.'} as const;
export const EVIDENCE_VISIBILITY_COPY={
 invalid:'Wähle das Foto erneut.',missing:'Das Foto ist nicht mehr da. Lade den Auftrag neu.',
 forbidden:'Die Sichtbarkeit von Fotos darfst du nicht ändern.',conflict:'Das Foto wurde gerade geändert. Lade es neu und wähle die Sichtbarkeit noch einmal.',
 save:'Die Sichtbarkeit ist nicht gespeichert. Versuch es erneut.',
 cancelled:(order:string)=>`Auftrag ${order} ist storniert – die Foto-Freigabe entfällt.`,
 toCustomer:'Für Kunden sichtbar machen',toInternal:'Nur intern zeigen',
 customerHistory:(name:string)=>`Foto ${name} für Kunden freigegeben`,
 internalHistory:(name:string)=>`Foto ${name} auf intern gesetzt`,
 retryTask:(name:string)=>`Sichtbarkeit von Foto ${name} erneut speichern`,
} as const;
/** PL13.11.00:14 deferred sales-stage sources. */
export const DEFERRED_LEGACY_COPY={unavailable:"Kommt nach dem Start dazu - bis dahin ausgeschaltet."} as const;
/** Existing compatibility denial text, now shared by canonical area gates. */
export const LEGACY_ACTION_ACCESS_COPY={forbidden:"Keine Berechtigung für diese Aktion."} as const;
export const PIN_LOGIN_COPY={
 unavailable:'Anmeldung gerade nicht möglich – wir sind dran.',
 incomplete:'Anmeldung konnte nicht sicher abgeschlossen werden.',
 blocked:(time:string)=>`Zu viele Versuche. Versuch es um ${time} wieder.`,
 personenleiste:'Wähle dich aus',
 willkommen:'Willkommen',
 personWaehlen:'Wer bist du? Person wählen',
 nichtDu:(vorname:string)=>'Nicht '+vorname+'? Person wählen',
 anderePerson:'Andere Person',
 personenblatt:'Wer meldet sich an?',
 wartungAusgeblendet:(n:number)=>`${n} Logins sind ausgeblendet, weil Angaben fehlen. Die Wartung ergänzt sie in den Einstellungen.`,
 nichtVerfuegbar:'Die Anmeldung ist gerade nicht erreichbar. Versuch es in einer Minute noch einmal.',
 laedt:'Anmeldung wird geladen …',
 mitEmail:'Mit E-Mail anmelden',
 mitCode:'Mit Code anmelden',
 meldetAn:'Anmeldung läuft …',
 anmelden:'Anmelden',
 pinStellen:(n:number)=>`${n} von 4 Stellen eingegeben`,
 ziffernblock:'Ziffernblock',
} as const;
export const MAIL_REQUEST_CONFLICT_COPY='Diese Anfragekennung gehört zu einer anderen Nachricht. Öffne den gespeicherten Versand.';
export const ACTOR_COPY={
 app:'App',objektVerlaufNeutral:'Vorgang geändert',
 unreadable:'Zuständigkeit gerade nicht lesbar - lade den Auftrag neu.',reload:'Neu laden',
 assignmentError:(code:string)=>code==='CONFLICT'?'Der Auftrag wurde geändert. Du siehst jetzt den aktuellen Stand.':code==='FORBIDDEN'?'Du darfst die Zuständigkeit für diesen Auftrag nicht ändern.':code==='NOT_FOUND'?'Du kannst diesen Auftrag nicht mehr aufrufen.':code==='VALIDATION_ERROR'?'Der Auftrag hat sich inzwischen geändert. Lade ihn neu und übernimm ihn dann.':'Du kannst die Zuständigkeit gerade nicht laden oder speichern. Versuche es erneut.',
 missingCase:'Für diesen Vorgang fehlt ein belegtes Anlageereignis.',
 received:(name:string,at:string)=>'Eingang erfasst von '+name+' · '+at,
 created:(name:string,at:string)=>'Angelegt von '+name+' · '+at,
 last:(name:string,action:string)=>'Zuletzt: '+name+' · '+action,
 responsible:(name:string)=>'Zuständig: '+name,unassigned:'Noch niemand zuständig',
 missing:'Für diesen Auftrag fehlt ein belegtes Anlageereignis.',unknownLogin:'Loginname nicht mehr verfügbar',
 take:'Übernehmen',mine:'Deins',saving:'Deine Zuständigkeit wird gespeichert.',taken:'Du hast den Auftrag übernommen.',failed:'Du hast den Auftrag noch nicht übernommen. Tippe noch einmal auf Übernehmen.',
 action:(type:string,kind:'order'|'quote'|'complaint'='order')=>type==='rechnung.erfassen'?'Rechnung erfasst':type==='rechnung.unklar'?'Rechnung zur Klärung abgelegt':type==='rechnung.status'?'Rechnung geändert':type==='rechnung.klaeren'?'Rechnung geklärt':type==='INTAKE:angelegt'?'Eingang angelegt':type==='INTAKE:original_gespeichert'?'Original gesichert':type==='INTAKE:zugeordnet'?'Kunde zugeordnet':type==='INTAKE:umgehaengt'?'Zuordnung geändert':type.startsWith('INTAKE:')?'Eingang bearbeitet':type==='QUOTE_LIFECYCLE_V04:accept'?'Zusage übernommen':type==='QUOTE_LIFECYCLE_V04:sent'?'KV gesendet':type==='QUOTE_LIFECYCLE_V04:extend'?'Gültigkeit verlängert':type==='QUOTE_CREATED_V1'?'KV angelegt':type==='COMPLAINT_CHANGED_V1:aufnehmen'?'Reklamation aufgenommen':type==='COMPLAINT_CHANGED_V1:entscheiden'?'Reklamation entschieden':type==='ORDER_TASK_ASSIGNED_V1'?'Zuständigkeit übernommen':type==='ORDER_INTAKE_CREATED_V1'?'Auftrag angelegt':type==='ORDER_PROMISED_DUE_DATE_CHANGED_V1'?'Termin geändert':type==='PAYMENT_MODE_SET_V1'?'Zahlungsmodus geändert':type==='PAYMENT_CONFIRMED_V1'?'Zahlung erfasst':type.includes('PICKED_UP')?'Ware ausgegeben':type.includes('FROZEN')?'Fertig gemeldet':kind==='quote'?'KV geändert':kind==='complaint'?'Reklamation geändert':'Auftrag geändert',
 mail:(sender:string)=>'Mail von '+sender,
};
export const MAIL_RESEND_COPY={
 canceledCompleted:(customer:string)=>`Storno an ${customer} gesendet`,
 confirm:(customer:string)=>'Mail an '+customer+' erneut senden – nicht im Postausgang gefunden',
 canceledTask:(invoice:string,customer:string)=>{
  const prefix='Storno an ',suffix=' senden – Rechnung '+invoice+' kam trotz Storno an';
  const space=120-Array.from(prefix+suffix).length;
  if(space<1)throw Error('INVOICE_TASK_TITLE_NO_CUSTOMER_SPACE');
  const name=Array.from(customer);
  return prefix+(name.length>space?name.slice(0,space-1).join('')+'…':customer)+suffix;
 },
 canceledTaskDescription:(invoice:string,customer:string,sentAt:string|null)=>'Kunde: '+customer+'\nRechnung: '+invoice+'\nSendezeit: '+(sentAt?new Intl.DateTimeFormat('de-DE',{dateStyle:'medium',timeStyle:'medium',timeZone:'Europe/Berlin'}).format(new Date(sentAt)):'nicht belegt'),
 canceled:(invoice:string)=>'Rechnung '+invoice+' ist storniert – Versand nicht mehr nötig'
};
export const MANAGED_USER_COPY={
  forbidden: "Nutzer dürfen nicht geändert werden.",
  pinChange: (name: string) => `Neue PIN meldet ${name} auf allen Geräten ab.`,
  handySignOut: (minutes: number) => `Handy nach ${minutes} Minuten ohne Bedienung abmelden`,
  handyDuration: 'Handy bleibt angemeldet',
  handyDays: 'Tage',
  handyInvalid: 'Trag eine ganze Anzahl Tage ab 1 ein.',
} as const;
/** Owner 19.11.: literal vorfinal source copy, separate from frozen V45 flows. */
export const VORFINAL_COPY = {
  "vorfinal.kopf.plus.label": "Neuer Eingang",
} as const;
/** S19 component inspection, never a simulated domain command. */
export const COMPONENT_PREVIEW_COPY={
 title:'Bausteine · TEST',notice:'TEST-Vorschau: Hier wird nichts gespeichert oder verschickt.',
 component:'Baustein',state:'Darstellung',normal:'Normal',loading:'Laden',disabled:'Deaktiviert',
 source:'Auftrag',open:'Auftrag öffnen',refresh:'Neu laden',
 missing:'Wähle einen TEST-Auftrag aus der Auftragsliste.',
 unavailable:'Die Quelle ist nicht lesbar. Lade sie erneut.',
 unbound:'Der Fachbefehl wird im zugehörigen Bereich verbunden.',
 noFact:'Diese Angabe ist nicht belegt.',draft:'Deine Eingabe bleibt nur in dieser Vorschau.',
 overlay:'Dialog öffnen',field:'Deine Eingabe',history:'Belegter Verlauf',
 errors:{offline:'Kein Netz',server:'Server nicht erreichbar',conflict:'Stand geändert',permission:'Recht fehlt',
  empty:'Keine Daten',mailbox:'Postfach nicht erreichbar',send_unknown:'Versand noch unklar',save:'Speichern fehlgeschlagen'},
 names:{hauptaktion:'Hauptaktion',vertiefung:'Vertiefung',verlauf:'Verlauf',formularfeld:'Formularfeld',
 lage:'Lage',suchtreffer:'Suchtreffer',fehler:'Fehler',werkstattkachel:'Werkstattkachel',teilchip:'Teilchip',
 zeit:'Arbeitszeit',overlay:'Dialog',mehrarbeit:'Mehrarbeit',kundenbild:'Kundenbild',
 kv_dokument:'KV-Dokument',kv_verlauf:'KV-Verlauf',eingang:'Eingang'},
} as const;
/** U-291: local cancellation is not a confirmed server reversal. */
export const PENDING_UNDO_COPY={title:'Wartende Aktionen',undo:'Rückgängig',
 count:(count:number)=>`${count} Aktionen warten`,
 remaining:'Zeit für Rückgängig',pending:'Wartet auf Übertragung',started:'Übertragung gestartet',
 unknown:'Deine wartenden Änderungen sind gerade nicht lesbar.',
 unconfirmed:'Rückgängig wurde nicht bestätigt. Lade den aktuellen Stand.',
} as const;
export const SURFACE_ASSIGNMENT_COPY={
 open:'Oberfläche zuordnen',
 title:(value:string,number:string)=>{
  const suffix=`“ in Auftrag ${number} zuordnen`,limit=90-'Oberfläche „'.length-suffix.length;
  return `Oberfläche „${value.length>limit?value.slice(0,Math.max(0,limit-1))+'…':value}${suffix}`;
 },
 proposal:(label:string)=>`Als ${label} zuordnen`,
} as const;
/** PL20.11 L1: operating limits in the existing company settings. */
export const DIALOG_LOAD_COPY={unavailable:'Der Dialog hat sich nicht geladen – lade die Seite neu.',mailUnavailable:'Die Mailansicht hat sich nicht geladen – lade die Seite neu.',reload:'Neu laden'} as const;
export const ORDER_SCANNER_COPY={
 customerNumber:(value:string)=>`Kundennummer: ${value}`,
 title:'Durchlaufpapier scannen',description:'Halte den QR-Code vom Durchlaufpapier in den Rahmen. Die Position öffnet sich von selbst.',close:'Schließen',cameraLabel:'Kamerabild',
 loading:'Kamera wird vorbereitet …',denied:'Kamera nicht freigegeben · Code unten eingeben.',unavailable:'QR-Erkennung ist hier nicht verfügbar · Code unten eingeben.',
 field:'Auftragsnummer oder QR-Link',reading:'Wird gelesen …',open:'Öffnen',invalid:'Der QR-Code enthält keinen Auftrag.',numberMissing:'Auftragsnummer fehlt.',
 multiple:'Mehrere Aufträge passen. Bitte auswählen.',empty:'Kein Auftrag passt zu diesem Code.',readFailed:'Der Auftrag konnte nicht sicher gelesen werden.',frameFailed:'Das Kamerabild konnte nicht gelesen werden · Code unten eingeben.',
} as const;
/** Statische Beschriftungen der abgenommenen Tag-/Menü-Vorlage. */
export const APP_SHELL_COPY={
 skipToContent:'Zum Inhalt',mainMenu:'Hauptmenü',openMainMenu:'Hauptmenü öffnen',closeMainMenu:'Hauptmenü schließen',
 searchOpen:'Suche öffnen',accountOpen:'Konto öffnen',situation:'Deine Lage',moreAreas:'Weitere Bereiche',
 mobileSituation:'Nächster Termin und Zahlungsrisiko',timeBand:'Zeit am Band ansehen',viewWorkshop:'In der Werkstatt ansehen',
} as const;
/** PLAN_LADEZEIT E3: only stale model facts use these refresh messages. */
export const TODAY_MODEL_COPY={
  message:'Nachricht', viewMessage:'Nachricht ansehen', noRequests:'Keine offenen Anliegen.',
  furtherSteps:(count:number)=>count===1?'1 weiterer Schritt':count+' weitere Schritte',
  overdueOrders:(count:number)=>count+' über Termin',
  unnotified:(count:number)=>count+' abholbereit, nicht informiert',
  withoutWorkTime:(count:number)=>count+' ohne Arbeitszeit',
  pickupTimeOpen:'Heute · Uhrzeit offen',
  noAreas:'Noch keine Bereiche freigegeben',ordersUnavailable:'Aufträge konnten nicht geladen werden',dayForbidden:'Du kannst den Tagesbestand nicht öffnen.',
  nothingOpen:'Nichts offen',noOrders:'Noch keine Aufträge erfasst.',newIntake:'Neu erfassen',goodsOut:'Ware raus',
  openOrder:'Auftrag öffnen',viewMail:'Mail ansehen',collectMoney:'Geld einfordern',openBundle:'Bündel öffnen',
  completedForYou:(count:number)=>`Für dich erledigt · ${count}`,completedTitle:'Für dich erledigt',
  noPersonalCompletions:'Heute sind keine automatischen Erledigungen für dich vermerkt.',close:'Schließen',
  inquiriesNeeded:(count:number)=>count===1?'Anliegen braucht dich':'Anliegen brauchen dich',
  homeTitle:'Dein Tag',priority:'Jetzt wichtig',file:'Akte',photo:'Auftragsfoto',requests:'Kunden und Anliegen',waiting:'Worauf wir warten',waitingGoods:'Wartet auf Ware',waitingCustomer:'Wartet auf Kunde',noWaitingQuotes:'Kein Kostenvoranschlag wartet auf Antwort oder Ware.',waitingCount:(count:number)=>String(count)+(count===1?' wartet':' warten')+' auf Antwort oder Ware',steps:'Alle nächsten Schritte',upcoming:(count:number)=>count===1?'1 Termin in den nächsten 7 Tagen':`${count} Termine in den nächsten 7 Tagen`,cardRefreshing:'Diese Karte holt sich gerade den neuesten Stand.',reload:'Jetzt laden',mainRefreshing:'Ich hole gerade den neuesten Stand – dein nächster Schritt erscheint gleich.',preparedStand:(time:string)=>`Stand ${time}`,partUnavailable:(block:string)=>`${block} lädt gerade nicht – tippe zum Neuladen`,rebuildButton:'Startseite neu aufbauen',rebuildRunning:'Ich baue die Startseite gerade neu auf – das dauert ein paar Sekunden.',rebuildDone:'Die Startseite ist neu aufgebaut.',
  anordnen:'Kacheln anordnen', anordnenHinweis:'Zieh eine Kachel an ihren neuen Platz.', anordnenTasten:' Mit den Pfeiltasten geht es auch.',
  anordnenBehalten:'Diese Anordnung behalten', anordnenAbbrechen:'Abbrechen', anordnenGespeichert:'Deine Anordnung ist gespeichert.',
  anordnenNetz:'Deine Anordnung braucht Netz zum Speichern – sie bleibt hier, bis du es noch einmal versuchst.',
  anordnenRechte:'Deine Kacheln haben sich geändert – ich habe die aktuelle Anordnung geladen.',
  photoView:{targets:'Zum Vorgang',order:'Auftrag',record:'Vorgangsakte',add:'Foto hinzufügen',workshop:'Werkstattfoto',intake:'Eingangsfoto',originalSize:'Originalgröße',originalSizeTitle:'Originalgröße anzeigen',imageLabel:'Teilebild'},
} as const;
export const TODAY_PLAN_COPY={nextPickup:(minutes:number,number:string)=>`In ${minutes} Min. · Abholung ${number}`,title:'Tagesplan',now:(time:string)=>'Jetzt '+time,asOf:(time:string)=>'Stand '+time,period:'Zeitraum',today:'Heute',pickupTimeOpen:'Heute · Uhrzeit offen',week:'7 Tage',edit:'Bearbeiten',calendarTitle:'Kalender bearbeiten',closeCalendar:'Kalender schließen',
 empty:'Keine Auftrags- oder Abholtermine in diesem Zeitraum.',loading:'Termine werden geladen …',partial:'Ein Teil der Termine konnte nicht geladen werden.',unavailable:'Termine konnten nicht geladen werden.'} as const;
export const TODAY_OUTLOOK_COPY={
 aria:'Outlook-Belegung',title:'Outlook · belegt',loading:'Belegung wird geladen …',
 unconfigured:'Keine Kalenderquelle eingerichtet.',unavailable:'Belegung nicht verfügbar.',
 empty:'Keine Belegung in diesem Zeitraum.',reload:'Neu laden',separator:' · ',rangeSeparator:' – ',
 loadFailed:'Outlook-Belegung konnte nicht geladen werden.',
} as const;
export const DAY_CALENDAR_SETTINGS_COPY={
 unavailable:'Kalendereinstellungen sind nicht verfügbar.',loadFailed:'Kalendereinstellungen konnten nicht geladen werden.',
 saved:'Kalenderquelle gespeichert.',conflict:'Der Firmenstand hat sich geändert. Bitte neu laden.',
 saveFailed:'Kalenderquelle konnte nicht gespeichert werden.',confirmFailed:'Kalenderquelle konnte nicht bestätigt werden.',
 title:'Outlook im Tagesplan',calendarId:'Kalender-ID im verbundenen Postfach',showTitles:'Termintitel anzeigen',
 save:'Kalenderquelle speichern',reload:'Neu laden',
} as const;
export const TODAY_ORDER_TERM_COPY={needsAction:'Fertigtermin braucht Handlung',finishedOverdue:'Fertigtermin überschritten · fertig zur Übergabe'} as const;
export const TODAY_INVOICE_COPY={
 title:'Offene Rechnungen',
 count:(count:number)=>count===1?'1 offener Posten':`${count} offene Posten`,
 openInvoices:(count:number)=>count===1?'1 Rechnung offen':`${count} Rechnungen offen`,
 overdueInvoices:(count:number)=>count===1?'1 Rechnung überfällig':`${count} Rechnungen überfällig`,
 receivables:'Forderungsbestand',openTotal:'Gesamt offen',overdueTotal:'Davon überfällig',
 overdue:'überfällig',daysOverdue:(days:number)=>days===1?'1 Tag überfällig':`${days} Tage überfällig`,
 due:(date:string)=>`Zahlungsziel ${date}`,
 open:(number:string,name:string,amount:string,due:string)=>`Rechnung ${number} öffnen · ${name} · ${amount} · ${due}`,
 other:'Weitere Wege',customer:(name:string)=>`Kundenkarte ${name}`,order:(number:string)=>`Auftrag ${number}`,
 paymentOpen:'Rechnung übermittelt · Zahlung steht aus.',clarifyPayment:'Zahlung klären',openPickup:'Abholung öffnen',
 original:'Rechnung',openPdf:'Rechnung öffnen',
} as const;
export const TODAY_OWN_NOTE_COPY={
 title:'Eigene Notizen',placeholder:'Was möchtest du dir für heute merken?',saved:'Automatisch gespeichert',
 invalid:'Notiz für heute',changed:'Deine Notiz wurde inzwischen geändert · neuen Stand laden und erneut speichern',
 failed:'Nicht gespeichert · Eingaben sind noch da.',
 completed:'Notiz abgehakt',
} as const;
export const PAGE_READ_COPY={orderIncomplete:(number:string)=>`Auftrag ${number} ist gerade nicht lesbar · öffne den Auftrag.`,loading:"Deine Arbeitsfläche wird geladen.",sourceIncomplete:"Diese Quelle ist gerade nicht erreichbar · Erneut laden.",qualificationUnknown:"Den Status kann ich gerade nicht laden.",partial:"Ein Teil der Aufträge fehlt noch · Deine übrigen Aufgaben bleiben sichtbar.",reload:"Erneut laden",settingsPending:"Die neuen Abfragewerte sind noch nicht verfügbar.",timeout:"Abfragezeit in Millisekunden",mailBatch:"Rechnungen je Versandtakt",invalid:"Abfragezeit und Versandgrenze brauchen ganze Zahlen größer null.",refreshLeaseInvalid:(seconds:number)=>`Du kannst die Nachlauf-Frist nur zwischen 1 und ${seconds} Sekunden speichern.`,refreshLeaseTooLong:(seconds:number)=>`Du kannst die Nachlauf-Frist auf höchstens ${seconds} Sekunden setzen.`} as const;
export const TODAY_WEEK_COPY={
 title:'Diese Woche fertig',
 open:'Diese Woche fertig – Liste öffnen',
 header:(amount:string)=>'Diese Woche fertig: '+amount,
 close:'Schließen',
 workshop:'Werkstatt',
 total:'Fertig gemeldeter Auftragswert',
 since:'seit Montag',
 workday:'Werkstatttag',
 daily:'Tageswert',
 running:'Wochenstand',
 graph:'Tagesmeldungen und kumulierter Auftragswert',
  weekPositions:'Fertigmeldungen dieser Woche',
  dayPositions:(day:string)=>'Fertigmeldungen · '+day,
  throughPositions:(day:string)=>'Fertigmeldungen bis '+day,
  noPositions:'Keine Daten',
  unvalued:'Unbewertet',
 method:'Berechnungsgrundlage',
 today:'bis jetzt',
 source:'Die Summe enthält die Nettowerte der Fertigmeldungen seit Montag. Heute fertig gemeldete Aufträge fließen in den heutigen Tageswert ein.',
 methodBody:'Die Wochenübersicht übernimmt die Tageswerte der Fertigmeldungen. Heute neu fertig gemeldete Aufträge fließen mit ihrem Nettowert in den laufenden Tag ein. Zahlungseingänge werden separat erfasst.',
} as const;
export const KREILE_KOPF_KUERZEL = 'GK';

/** Wortlaut der Eingabewähler aus dem eingefrorenen Owner-Design. */
export const FELDWAHL_COPY = {
  datum: 'Datum', uhrzeit: 'Uhrzeit', wert: 'Wert direkt eingeben',
  abbrechen: 'Abbrechen', ausserhalb: 'Dieser Wert liegt außerhalb des verfügbaren Bereichs.',
  vorherigerMonat: 'Vorheriger Monat', naechsterMonat: 'Nächster Monat',
  stunden: 'Stunden', minuten: 'Minuten',
  groesser: (einheit: string) => einheit + ' erhöhen',
  kleiner: (einheit: string) => einheit + ' verringern',
  zeitWaehlen: (wert: string) => wert + ' wählen',
  zeitEinsetzen: (wert: string) => wert + ' Uhr ins Formular einsetzen',
  ziffern: 'Ziffern', komma: 'Dezimalkomma', loeschen: 'Letzte Stelle löschen',
  tastatur: 'Gerätetastatur', leeren: 'Leeren', uebernehmen: 'Wert übernehmen',
  plus: 'Um einen Schritt erhöhen', minus: 'Um einen Schritt verringern',
} as const;
export const WHAT_IS_NEW_COPY = {
 unavailable:'Diese Neuerung ist bei dir noch nicht eingeschaltet.',
} as const;
