/** Existing search messages, unchanged for the cached read boundary. */
export const TENANT_SEARCH_COPY={unavailable:'Die internen Bestände konnten nicht sicher durchsucht werden.',denied:'Diese Suche ist für die aktuelle Sitzung nicht freigegeben.'} as const;
export const SEARCH_NAME_MATCH_COPY={phonetic:'Klingt gleich',spelling:'Ähnliche Schreibweise'} as const;
export const SEARCH_DIALOG_COPY={
  aria:'Suche',close:'Suche schließen',inputAria:'Name, Teil oder Nummer suchen',placeholder:'Suchen',loading:'Interne Bestände werden durchsucht …',
  hitType:{order:'Auftrag',customer:'Kunde',quote:'KV',invoice:'Rechnung',document:'Dokument'},
  actionType:'Aktion',actions:{intake:'Neu erfassen',goodsOut:'Ware raus',finish:'Fertig melden',extraWork:'Mehrarbeit',week:'Woche ansehen'},
} as const;
