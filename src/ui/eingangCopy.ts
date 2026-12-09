/** S54e packet: existing supplier creation keeps the structured original's prefill. */
export const INTAKE_FILE_CONTEXT_COPY={contextMismatch:'Eingang gehört nicht zu diesem Kontext.',
 contextForbidden:'Dokumente und Fotos sind nicht erlaubt.',
 stationPhoto:'Nur JPG, PNG oder WebP bis 12 MiB sind erlaubt.',
 releaseOriginal:'Original freigeben',
 photoDetails:(mime:string,bytes:number,at:string)=>`${mime} · ${bytes.toLocaleString('de-DE')} Byte · ${at}`,
 pending:'Die Datei bleibt auf diesem Gerät und wartet auf die Übertragung.'} as const;
export const INTAKE_CAPTURE_VIEW_COPY={
  manual:'Ohne Vorlage',reading:'Wird gelesen …',proposal:'Vorschlag der App',readAgain:'Erneut lesen',assignManually:'Manuell zuordnen',
  readerMissing:'Der Lesedienst ist nicht eingerichtet. Deine Notiz bleibt erhalten.',
  readerUnavailable:'Der Lesedienst antwortet nicht. Deine Notiz bleibt erhalten.',
  customerSearchUnavailable:'Die Kundensuche ist nicht erreichbar. Deine Notiz bleibt erhalten.',
  proposalUnavailable:'Der Zuordnungsdienst antwortet nicht. Der Eingang ist gespeichert.',reloadProposal:'Vorschlag erneut laden',
  title:'Eingang',dialogLabel:'Dein Eingang',close:'Eingang schließen',brand:'K',environment:'TEST',dictate:'Diktat',dictateStop:'Stopp',dictateTitle:'Diktat starten oder beenden',dictateUnavailable:'Diktat wird von diesem Browser nicht unterstützt',
  photoPreview:'Letzte Aufnahme',photoSaved:'Foto gespeichert',photoRetry:'Übertragung offen',
  saving:'Wird gesichert …',photo:'Foto',photoTitle:'Foto aufnehmen',note:'Notiz',noteAria:'Dein Anliegen',notePlaceholder:'Was ist eingegangen?',dropFile:'Dateien hier ablegen',clipHint:'Datei über die Büroklammer einfügen',chooseFile:'Datei ins Notizfeld einfügen',
} as const;
export const ORIGINAL_VIEW_COPY={targets:'Zum Vorgang',customer:'Kunde',order:'Auftrag',record:'Vorgangsakte',details:'Erkennung und Dateiangaben'} as const;
export const INCOMING_INVOICE_COPY={addSupplier:'Lieferant ergänzen',confirmIban:'IBAN telefonisch bestätigt',taxRateMismatch:'Steuersätze passen nicht zur Gesamt-USt · prüf die Rechnung',supplierSearchUnavailable:'Lieferantensuche nicht verfügbar · Fehlercode: INVOICE_SUPPLIER_SEARCH_FAILED.',originalAccessMissing:'Dafür fehlt dir das Recht Original'} as const;
// TODO_PL: Fehlermeldungen zur Paketablage finalisieren.
export const WARE_OHNE_BEZUG_COPY={
 ablagesort:'Gib den Ablageort an, damit du das Paket wiederfindest.',
 eingangFehlt:'Öffne den Eingang erneut. Das Paket wurde hier nicht gefunden.',
 auftragFehlt:'Wähle einen offenen Auftrag für das Paket.',
 geaendert:'Öffne den Eingang erneut. Das Paket wurde inzwischen geändert.',
 schonZugeordnet:'Das Paket gehört bereits zu einem Auftrag. Öffne den gespeicherten Bezug.',
 recht:'Für die Ablage und Zuordnung brauchst du den Bereich Eingang.',
 speichern:'Das Paket konnte nicht sicher gespeichert werden. Öffne den Eingang erneut.',
 sitzung:'Melde dich an, um das Paket zu speichern.',
 paketLiegt:(ort:string)=>`Paket ohne Bezug liegt in ${ort}`,
} as const;

export const EINGANG_VORSCHLAG_COPY={
  sollZuordnen:(kunde:string)=>`Soll ich den Eingang ${kunde} zuordnen?`,
  jaZuordnen:'Ja, zuordnen',vonWem:'Von wem ist das?',fertig:'Alles aus diesem Eingang ist erledigt',
  sollKvVorbereiten:(kunde:string)=>`Soll ich für ${kunde} einen KV vorbereiten?`,
  jaKvVorbereiten:'Ja, KV vorbereiten',
  weiterMit:(anliegen:string)=>`Weiter mit ${anliegen}`,
  veraltet:'Eingang wurde inzwischen geändert · bitte neu lesen.',
  ungueltig:'Eingang oder Vorschlag ist ungültig.',recht:'Vorschläge benötigen Eingang.',
} as const;

export const eingangCopy = {
  rechnungswiderspruch: 'PDF und XML widersprechen',
  rechnungLieferantFest: (nummerIntern:string,status:string) =>
    `Rechnung ${nummerIntern} ist ${status} – den Lieferanten änderst du nur an einer offenen oder unklaren Rechnung.`,
  rechnungLieferantGesetzt: (name:string) => `Lieferant gesetzt · ${name}`,
  rechnungAufgabeFehlt: 'Rechnungsaufgabe fehlt.',
  rechnungBereichVorschlag: (nummer:string,von:number,bis:number) =>
    `Rechnung ${nummer} · Seite ${von}–${bis}`,
  rechnungBereichErfasst: (nummerIntern:string,von:number,bis:number) =>
    `Seite ${von}–${bis} · erfasst als ${nummerIntern}`,
  umhaengenRechnungKunde: (datei?:string,nummerIntern?:string) => {
    if(!nummerIntern)return 'An diesem Eingang hängt eine Lieferantenrechnung. Lass sie zuerst als ungültig ablegen, dann hängst du den Eingang an einen Kunden.';
    const rechnung=datei?`${datei} trägt Rechnung ${nummerIntern} eines Lieferanten.`:`Rechnung ${nummerIntern} ist eine Lieferantenrechnung an diesem Eingang.`;
    return `${rechnung} Lege die Rechnung zuerst als ungültig ab, dann hängst du den Eingang an einen Kunden.`;
  },
  keinVorgangMitRechnung: (nummerIntern?:string) =>
    `${nummerIntern?`Rechnung ${nummerIntern}`:'Eine Rechnung'} hängt an diesem Eingang. Klär sie zuerst als doppelt oder ungültig, dann legst du den Eingang ohne Vorgang ab.`,
  // TODO_PL: Wortlaut für eine Rechnung, deren Lieferantenwechsel der Schreibkern ablehnt.
  umhaengenRechnungFehlgeschlagen: (nummerIntern?:string) =>
    nummerIntern?`Rechnung ${nummerIntern} konnte nicht umgehängt werden. Öffne die Rechnung und lies ihren aktuellen Stand.`
      :'Die Rechnung konnte nicht umgehängt werden. Lass ihren aktuellen Stand prüfen.',
  rechnungIbanNurAmBeleg: (iban:string,lieferant:string) =>
    `IBAN ${iban} steht nur an dieser Rechnung – bestätige sie telefonisch, dann übernimmt die App sie für ${lieferant}.`,
  rechnungSeitenBelegt: (von:number,bis:number,datei:string,nummerIntern:string) =>
    `Seite ${von}–${bis} von ${datei} gehört schon zu Rechnung ${nummerIntern}. Wähl die übrigen Seiten.`,
  rechnungDateiBelegt: (datei:string,nummerIntern:string) =>
    `${datei} ist schon ganz als Rechnung ${nummerIntern} erfasst. Gehört ein Teil zu einer anderen Rechnung, grenz zuerst die Seiten von ${nummerIntern} ein.`,
  verdaechtigerText: 'Verdächtiger Text',
  eigeneFirma: 'Eigene Firma',
  gleicherBeleg: 'Gleicher Aussteller, gleiche Belegart und Nummer',
  tag: {
    eingang: 'Eingang',
    offen: 'Eingang öffnen',
    wartet: 'Wartet auf Zuordnung',
    seit: (tage:number) => 'seit '+tage+' Tagen',
    unklar: 'Vorschlag öffnen',
    unsicher: 'Zuordnung noch unklar',
    nachfassen: 'Gegenvorschlag nachfassen',
    gegenvorschlag: 'Kunde hat noch nicht geantwortet',
  },
  kandidatGrund: {
    ustid: 'USt-ID stimmt',
    adresse: 'E-Mail-Adresse stimmt',
    domain: 'E-Mail-Domain stimmt',
    name: 'Name passt',
    telefon: 'Telefonnummer stimmt',
    mailfaden: 'Gleicher Mailfaden',
    teil: 'Passendes Teil',
    ware_erwartet: 'Ware erwartet',
  },
} as const;
export const INTAKE_CATALOG_LINK_COPY='Leistungskatalog';
export const INTAKE_MISSING_LEAD_TIME_COPY=(leistung:string)=>`Durchlaufzeit für ${leistung} fehlt`;
export const MAIL_IMPORT_COPY={timeUnknown:'Eingangszeit fehlt',failed:'Import fehlgeschlagen',detail:(failure:{reason:string|null;graphMessageId:string|null})=>['Import fehlgeschlagen',failure.reason??MAILBOX_SYNC_COPY.unavailable,failure.graphMessageId??MAILBOX_SYNC_COPY.unavailable].join(' · '),task:(id:string)=>`Mail ${id} importieren – Import fehlgeschlagen`} as const;
export const MAILBOX_SYNC_COPY={retryTask:'Mailabruf fortsetzen – Fortschritt konnte nicht gesichert werden',unavailable:'Neue Mails momentan nicht abrufbar · bereits gesicherte Eingänge bleiben verfügbar.',pending:(count:number)=>`Mailabruf: noch ${count} Mails offen, der nächste Abruf holt sie`} as const;
/** PL13.11.09:23: photographs are present; choose the actual order. */
export const MESSAGE_COMPLAINT_ACTION_COPY={key:'messages.complaint_customer',text:'Reklamation mit Fotos aufnehmen - Auftrag wählen'} as const;
export const INTAKE_PENDING_WORKFLOW_COPY={quoteRequest:'Lege zuerst den KV zur Anfrage an'} as const;
export type SituationCommand='open-order'|'receive-quote'|'open-assignment'|'open-task'|'receive-order'|'convert-quote'|'save-blocked-goods'|'prepare-quote'|'preview-quote-change'|'request-photos'|'save-document'|'open-document'|'undo-document'|'undo-order'|'open-quote'|'create-customer';
export type SituationCandidate={id:string;kind:'customer'|'quote'|'order';label:string;reason:string};
export type SituationFacts={originalCount:number;context?:'capture'|'quote';recognizedText?:boolean;actor?:string|null;kind?:'ware'|'anfrage'|'rechnung'|'dokument'|'kontakt'|'notiz'|'unklar';customerId?:string|null;customerName?:string|null;candidates?:SituationCandidate[];recognized?:Array<{label:string;value:string|null|undefined;uncertain?:boolean}>;quote?:{id:string;number:string;customer:string;accepted:boolean;sent:boolean;goodsHere:boolean;location?:string|null;edition:number};match?:'ambiguous'|'chosen'|'unique-reader';requiredComplete?:boolean;document?:{number:string;complete:boolean;missing:string[]};complaint?:{orderNumber:string;photoCount:number};textChange?:{quoteNumber:string};completed?:{kind:'order'|'document';id:string;number:string;quoteNumber?:string;undoAvailable:boolean;booked?:boolean}};
export type SituationPresentation={id:string;phase:'start'|'situation'|'done';title:string;sentence:string;primary:{command:SituationCommand;label:string;id?:string;automatic?:boolean}|null;candidates:SituationCandidate[];chips:Array<{label:string;value:string;uncertain:boolean}>;fallback:{command:SituationCommand;label:string};undo:{command:'undo-order'|'undo-document';label:string;id:string}|null};
export const SITUATION_COPY={header:'Neuer Eingang',original:'Original ansehen',alternatives:'Anders zuordnen',assignment:'Anderen Kunden oder Vorgang wählen',editText:'Text ändern',morePhoto:'Weiteres Foto',readText:'Gelesener Text',task:'Aufgabe anlegen',pendingRead:'Wird gelesen …',pendingSave:'Wird gespeichert …',close:'Schließen',retry:'Erneut',uploadRetry:'Erneut übertragen',back:'Zurück',print:'Drucken',reload:'Erneut laden',kindLabels:{anfrage:'Auftrag/KV',ware:'Ware',rechnung:'Eingangsrechnung',dokument:'Dokument/Notiz zum Kunden',notiz:'Dokument/Notiz zum Kunden'},quote:{send:'KV per E-Mail senden',sendNow:'KV senden',mailSubject:(number:string)=>number,mailMissing:'Betreff und Nachricht ergänzen',mailRetry:'Mit gleicher Kennung erneut senden',loading:'KV wird geladen …',openOrder:'Auftrag öffnen',goods:'Paket kommt an',editDraft:'KV bearbeiten',rejectionReason:'Grund der Absage',chooseRejection:'Grund der Absage wählen',saveRejection:'Absage festhalten',changeQuestion:'Was soll geändert werden?',showChange:'Änderungsvorschlag anzeigen',backToCard:'Zurück zur KV-Karte',newEdition:(edition:number)=>'Fassung '+edition+' anlegen',waitingForGoods:'Sobald die Teile da sind, wird daraus mit einem Klick der Auftrag.',canRecordPhone:'Du kannst die telefonische Zusage festhalten.',phone:(customer:string)=>customer+' hat am Telefon zugesagt',edit:(edition:number)=>'Ändern · Fassung '+edition+' anlegen',reject:(customer:string)=>customer+' sagt ab',customer:'Kunde',parts:'Teile',price:'Preis',hours:'Arbeitszeit',due:'Fertig',edition:'Fassung',wishes:'Wünsche'},goods:{converted:(number:string)=>'Aus '+number+' wurde bereits ein Auftrag angelegt. Du öffnest denselben Auftrag.',labelPhoto:'Paketetikett fotografieren',contentPhoto:'Ware fotografieren',photoReason:'Zustand bei Annahme – hilft bei Rückfragen und Reklamationen',missingContent:(number?:string)=>'Inhalt fotografieren · dann Auftrag'+(number?' aus '+number:'')+' anlegen',missingQuantity:'Stückzahl eintragen',missingLocation:'Lagerplatz eintragen',missingEvidence:'Wortlaut der Zusage eintragen',missingCustomer:'In Kundenkarte ergänzen',location:'Lager vor Galvanik · Regal / Kiste',evidence:'Wortlaut der Zusage',blocked:'Ware gesperrt ablegen',phone:'Telefonische Zusage eintragen',openQuote:'KV öffnen',packaging:'Packstücke',goodCondition:'Unauffällig',deviation:'Abweichung',labelRole:'Etikett',contentRole:'Inhaltsfoto',ware:'Ware',fileRole:(name:string,kind:'uebersicht'|'teile')=>name+' · '+(kind==='uebersicht'?'Etikett':'Inhaltsfoto'),inspection:(condition:string|null,received:number|null,total:number|null)=>(condition==='unauffaellig'?'Unauffällig':'Abweichung')+' · '+(received??'—')+' von '+(total??'—')+' Packstücke'}} as const;
export function intakeStartTitle(actor?:string|null){return actor?.trim()?'Hey '+actor.trim().split(/\s+/u)[0]+', was kann ich für dich tun?':SITUATION_COPY.header;}
export function resolveIntakeSituation(f:SituationFacts):SituationPresentation{
 const base:SituationPresentation={id:'start',phase:'start',title:intakeStartTitle(f.actor),sentence:'',primary:null,candidates:[],chips:[],fallback:{command:'open-assignment',label:SITUATION_COPY.assignment},undo:null};
 if(f.context!=='quote'&&!f.originalCount&&!f.recognizedText&&!f.completed)return base;
 const v={...base,phase:'situation' as const,chips:(f.recognized??[]).filter((value):value is typeof value&{value:string}=>typeof value.value==='string'&&Boolean(value.value.trim())).map(value=>({label:value.label,value:value.value,uncertain:value.uncertain===true}))};
 if(f.completed){const done=f.completed;return {...v,id:'completed-'+done.kind,phase:'done',title:done.kind==='order'?'Erledigt: Auftrag '+done.number+(done.quoteNumber?' aus '+done.quoteNumber:''):'Erledigt: '+done.number+' abgelegt',sentence:done.kind==='order'?'Zusage war da, die Ware ist angekommen – ich habe den Auftrag angelegt.':done.booked?'Erkannt, abgelegt und verbucht.':'Erkannt und abgelegt.',primary:done.kind==='order'?{command:'open-order',label:'Auftrag '+done.number+' öffnen',id:done.id}:{command:'open-document',label:'Beleg ansehen',id:done.id},undo:done.undoAvailable?{command:done.kind==='order'?'undo-order':'undo-document',label:'Rückgängig',id:done.id}:null};}
 if(f.textChange)return {...v,id:'quote-text-change',title:f.textChange.quoteNumber+' per Text ändern',sentence:'Vorher und Nachher stehen nebeneinander. Du übernimmst nur die bestätigte Änderung.',primary:{command:'preview-quote-change',label:'Vorher → Nachher',id:f.textChange.quoteNumber}};
 if(f.complaint&&f.complaint.photoCount===0)return {...v,id:'complaint-no-photos',title:'Reklamation zu '+f.complaint.orderNumber+' · Fotos fehlen',sentence:'Fordere zuerst Fotos an. Ohne Foto wird keine Reklamation angelegt.',primary:{command:'request-photos',label:'Fotos anfordern',id:f.complaint.orderNumber}};
 if(f.document)return {...v,id:f.document.complete?'document-complete':'document-incomplete',title:f.document.complete?'Der Beleg '+f.document.number+' ist vollständig erkannt.':'Zum Beleg '+f.document.number+' fehlen Angaben.',sentence:f.document.complete?'Ich lege den Beleg über den bestehenden Belegweg ab.':'Noch offen: '+f.document.missing.join(', '),primary:{command:f.document.complete?'save-document':'open-document',label:f.document.complete?f.document.number+' ablegen':f.document.missing[0]??'Beleg öffnen',automatic:f.document.complete&&f.requiredComplete===true}};
 const candidates=(f.candidates??[]).filter(candidate=>Boolean(candidate.id&&candidate.label&&candidate.reason)).slice(0,3);
 if(candidates.length>1||f.match==='ambiguous')return {...v,id:'ambiguous',title:candidates.length+' passen gleich gut – tipp den richtigen an.',sentence:'Du wählst den passenden Vorgang. Es wird nichts still zugeordnet.',primary:null,candidates,fallback:{command:'open-task',label:'Ablegen · Zuordnung klären'}};
 if(f.quote){const q=f.quote;if(q.accepted&&!q.goodsHere)return {...v,id:'quote-waits-goods',title:'Zusage übernommen – jetzt fehlt nur die Ware.',sentence:q.number+' · '+q.customer,primary:{command:'receive-quote',label:SITUATION_COPY.quote.goods,id:q.id,automatic:false}};if(q.accepted)return {...v,id:'goods-accepted-quote',title:'Zusage da, Ware da – jetzt nur noch den Auftrag anlegen.',sentence:q.number+' · '+q.customer+' · Fassung '+q.edition,primary:{command:'convert-quote',label:'Auftrag aus '+q.number+' anlegen',id:q.id,automatic:f.match==='unique-reader'&&f.requiredComplete===true}};return {...v,id:'goods-unaccepted-quote',title:q.goodsHere?'Ware ist da – es fehlt nur die Zusage.':q.sent?q.number+' liegt bei '+q.customer+'.':'Du bereitest den KV vor.',sentence:q.location?'Ware liegt gesperrt in '+q.location+'.':q.customer+' hat diese Fassung noch nicht zugesagt.',primary:{command:q.goodsHere?'save-blocked-goods':'receive-quote',label:q.goodsHere?SITUATION_COPY.goods.blocked:SITUATION_COPY.quote.goods,id:q.id},fallback:{command:'open-quote',label:'Bei '+q.customer+' nachfragen'}};}
 if(f.kind==='anfrage')return {...v,id:'quote-request',title:f.customerName?'KV für '+f.customerName+' · aus der Anfrage':'Du hast eine KV-Anfrage aufgenommen.',sentence:'Die Angaben bleiben mit der Anfrage verbunden.',primary:{command:'prepare-quote',label:'KV vorbereiten'}};
 if(f.kind==='kontakt')return {...v,id:'contact',title:'Du hast Kontaktdaten aufgenommen.',sentence:'Der erkannte Kontakt bleibt am Original.',primary:{command:'create-customer',label:'Kunde anlegen'}};
 if(f.kind==='rechnung')return {...v,id:'document-open',title:'Du hast eine Rechnung aufgenommen.',sentence:'Die fehlenden Angaben ergänzt du am Beleg.',primary:{command:'open-document',label:'Rechnung prüfen'}};
 if(f.kind==='ware'||f.kind==='unklar'){const selected=candidates.length===1&&f.customerId?candidates[0]:null;return {...v,id:'goods-no-reference',title:selected?'Ware zu '+selected.label:'Absender nicht erkannt',sentence:selected?selected.reason:'Fotografier das Paketetikett, dann ordne ich sie zu.',primary:selected?.kind==='order'?{command:'receive-order',label:'Ware zu '+selected.label+' annehmen',id:selected.id}:null,candidates:selected?[]:candidates,fallback:{command:'open-task',label:'Ablegen · Absender klären'}};}
 return {...v,id:'note',title:'Vorschlag: als Aufgabe auf deinen Tag',sentence:'Grund: kein Kunde und kein Vorgang im Text. Der Wortlaut bleibt erhalten.',primary:{command:'open-task',label:SITUATION_COPY.task}};
}
export function quoteGoodsPrimary(f:{busy:boolean;retry:boolean;linked:boolean;gap:string|null;existing:boolean;canAccept:boolean;willOrder:boolean;number?:string}){
 if(f.busy)return SITUATION_COPY.pendingSave;if(f.retry)return SITUATION_COPY.retry;if(f.linked)return SITUATION_COPY.quote.openOrder;
 const gaps:Record<string,string>={Etikett:SITUATION_COPY.goods.labelPhoto,Inhalt:SITUATION_COPY.goods.missingContent(f.number),Packstücke:SITUATION_COPY.goods.packaging,Menge:SITUATION_COPY.goods.missingQuantity,Lager:SITUATION_COPY.goods.missingLocation,Zusage:SITUATION_COPY.goods.missingEvidence,Kunde:SITUATION_COPY.goods.missingCustomer,Zuordnung:SITUATION_COPY.goods.openQuote};
 if(f.gap&&gaps[f.gap])return gaps[f.gap];if(f.existing&&!f.willOrder)return f.canAccept?SITUATION_COPY.goods.phone:SITUATION_COPY.goods.openQuote;return f.willOrder?'Auftrag aus '+f.number+' anlegen':SITUATION_COPY.goods.blocked;
}
export type IntakeQuoteCandidate={id:string;number:string;customer:string;accepted:boolean;edition:number;goodsHere:boolean;location:string|null};
export function quoteCandidatePresentation(q:IntakeQuoteCandidate){return {id:q.id,kind:'quote' as const,label:q.customer+' · '+q.number,reason:q.accepted?'Zusage zur aktuellen Fassung liegt vor':'Offener KV dieses Kunden · Zusage fehlt'};}
export const QUOTE_PHOTO_COPY={condition:'Ware fotografieren · Zustand bei Annahme',optional:'Zusätzliches Zustandsfoto · optional',desktop:'Öffne die App auf Handy oder Tablet – die Kamera ist dort offen',chooseFile:'Stattdessen Datei wählen',finish:'Fotos übernehmen',cancel:'Foto-Anfrage beenden',qr:'QR-Code für Fotos mit Tablet/Handy',link:'Fotos für den PC öffnen',expired:'Foto-Anfrage abgelaufen · erneut anfordern',count:(n:number)=>n+' Fotos am Eingang'};
export const CAPTURE_COPY={"cancel":"Abbrechen","assign":"Anderen Kunden oder Vorgang wählen","order":"Auftrag oder KV erfassen","file":"Datei wählen","uploadRetry":"Erneut übertragen","retry":"Erneut versuchen","readDone":"Fertig · lesen","done":"Fertig","office":"Fürs Büro speichern","removeContext":"Kontext entfernen","readContext":"Kontext erneut laden","customer":"Kunde anlegen","newPhoto":"Neues Foto","original":"Original ansehen","acceptDevice":"PC möchte Fotos · Öffnen","invoice":"Rechnung prüfen","close":"Schließen","later":"Später zuordnen","anotherPage":"Weitere Seite"} as const;
export const CONCERN_COPY={title:'Du findest Nachricht und nächsten Schritt zusammen.',intro:'Nachricht, Kundendaten und Handlung bleiben beieinander.',categories:{kv:'KV',reklamation:'Reklamation',termin:'Termine',belege:'Belege',sonstiges:'Sonstiges'},categoryLabel:'Anliegenarten',missingSubject:'Betreff fehlt',missingCustomer:'Kunde noch nicht zugeordnet',missingSender:'Absender noch nicht zugeordnet',mail:'E-Mail',yourTurn:'Du bist dran',continued:'weitergeführt',openQuote:'KV öffnen',prepareQuote:'KV aus Nachricht öffnen',openMessage:'Nachricht öffnen',original:'Originalnachricht',missingText:'Nachrichtentext fehlt',empty:'Hier ist momentan kein Anliegen.',sentence:(quote:boolean,bound:boolean)=>quote?(bound?'Dein KV und die Nachricht bleiben zusammen. Öffne den gespeicherten Stand.':'Du kannst den KV aus dieser Nachricht vorbereiten. Die Angaben bleiben mit dem Original verknüpft.'):'Du findest die Nachricht und den bisherigen Verlauf am selben Ort.'};
export const QUOTE_PREPARATION_COPY={original:'Original dieser KV-Anfrage',wishes:'Bestätigte Hinweise aus Kunde und Anfrage',openFile:(name:string)=>name+' · Original ansehen',unavailable:'Original konnte nicht geöffnet werden · INTAKE_ORIGINAL_TARGET_NOT_MOUNTED.'};
const PACKAGE_UNAVAILABLE_COPY='Erwartete Ware konnte nicht sicher gelesen werden · Original bleibt erhalten.';
export const PACKAGE_COPY={waiting:'wartet auf Ware',rework:'Nacharbeit-Rücksendung erwartet',candidateTitle:'Von wem ist die Ware?',customer:(name:string)=>name+' · Kunde auswählen',history:'Dieses Teil gab es zuletzt bei',unavailable:PACKAGE_UNAVAILABLE_COPY};
export const PACKAGE_ONSITE_COPY={partial:(name:string,nr:string)=>'Kunde '+name+' und KV '+nr+' sind angelegt - korrigiere Ware/Menge und lege den Auftrag an.',openCustomer:'Kundenkarte öffnen',openQuote:'KV öffnen',discardDraft:'Entwurf verwerfen',discardReason:'Grund für das Verwerfen',discardReasonMissing:'Nenne den Grund. Das Original bleibt erhalten.',reload:'Stand neu lesen',conflict:'Der Vorgang wurde inzwischen ge\u00e4ndert. Lies den Stand neu und buche dann.',received:'Angenommene Menge',positions:'Positionen',partName:'Teil / Leistung',surface:'Oberfläche',price:'Preis',labelPhoto:'Paketetikett als Original',contentPhoto:'Inhaltsfoto als Original',packages:'Angenommene Packstücke',condition:'Zustand',customer:'Kunde',missingFields:(fields:readonly string[])=>'Es fehlen noch: '+fields.join(', ')+'.',blocked:(code:string,fields:readonly string[]=[])=>code==='VALIDATION_ERROR'?'Es fehlen noch: '+(fields.length?fields.join(', '):'bestätigte Warenangaben')+'.':code==='FORBIDDEN'?'Dir fehlt die Berechtigung. Du kannst den Entwurf mit Grund verwerfen.':code==='CONFLICT'?'Der gespeicherte Stand passt nicht mehr. Lies ihn neu oder verwirf den Entwurf mit Grund.':'Der Ausgang ist noch nicht bestätigt. Versuche es mit derselben Kennung erneut.',deviationReason:'Abweichungsgrund',savedDraft:'Paket-Entwurf gespeichert · unter „Der Tag“ fortsetzen',award:'Die Zusage auf dem Beilagzettel ist bestätigt',title:'Du ergänzt Kunde und Zusage zu diesem Paket.',open:'Kunde, Zusage und Ware übernehmen',confirm:'Auftrag anlegen',close:'Zurück zur Erfassung',pending:'Wird angelegt …',retry:'Mit gleicher Kennung erneut buchen',saved:(nr:string)=>'Wareneingang gebucht · '+nr,failed:'Nicht gespeichert · alle Eingaben sind noch da · ',source:'Wortlaut auf dem Beilagzettel',due:'Bestätigter Fertigtermin',location:'Lager vor Galvanik',choose:'Bitte wählen',missing:'Fehlende Angaben ergänzen; Original und Entwurf bleiben erhalten.',duplicate:'Vorhandenen Kunden wählen oder bestätigen, dass keiner passt.',chooseCustomer:(name:string)=>name+' · übernehmen',newConfirmed:'Keiner davon · neuen Kunden erfassen',readFailed:'Kundensuche nicht verfügbar · es wurde nichts angelegt.',draftMissing:'Entwurf konnte nicht sicher gespeichert werden · es wurde nichts angelegt.',handover:'Übergabe',pickup:'Abholung',shipping:'Versand',payment:'Zahlungsmodus',advance:'Vorkasse',cash:'Bar oder Karte bei Abholung',invoice:'Rechnung',otherCustomer:'Anderen Kunden wählen',frozen:'Der Buchungsversuch bleibt mit derselben Kennung gespeichert. Angaben werden bis zur Klärung nicht verändert.'} as const;
export const QUOTE_POSITION_COPY={title:'Positionen',position:(n:number)=>'Position '+n,remove:(n:number)=>'Position '+n+' entfernen',name:'Teil / Leistung',placeholder:'Katalog oder Freitext',quantity:'Menge',material:'Material',surface:'Oberfläche',choose:'Bitte wählen',unit:'Einheit',price:'Preis netto (€)',add:'Position hinzufügen'} as const;
export const PACKAGE_ASSIGN_COPY={notConnected:'Kundenzuordnung ist nicht verbunden · Original bleibt erhalten.',changed:'Kunde wurde inzwischen zugeordnet · neu lesen.',failed:'Zuordnung nicht bestätigt · Original und Auswahl bleiben erhalten.',unavailable:PACKAGE_UNAVAILABLE_COPY} as const;
export const INTAKE_MAIL_ADDRESS_MISSING_COPY='Adresse fehlt';
