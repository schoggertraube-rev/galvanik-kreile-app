import {XMLParser,XMLValidator} from 'fast-xml-parser';
import type {RohBewegung} from './csvProfil';

const namespacePrefix='urn:iso:std:iso:20022:tech:xsd:camt.053.';
const versions=['001.02','001.08'] as const;
type Version=(typeof versions)[number];
type Felder='format'|'satzart'|'buchungstag'|'valuta'|'betrag'|'waehrung';
type CamtFehler={zeile:number;feld:Felder;code:'FORMAT_UNBEKANNT'|'CAMT_VERSION_UNBEKANNT'|'WERT_UNGUELTIG'};
type CamtAuszug={
  kopf:{auszugId?:string;anfangCents?:number;endeCents?:number;von?:string;bis?:string;waehrung?:string};
  zeilen:RohBewegung[];
  fehler:CamtFehler[];
  formatVersion?:Version;
};
type Knoten={wert:unknown;raum:ReadonlyMap<string,string>};

function objekt(wert:unknown):Record<string,unknown>{
  return wert!==null&&typeof wert==='object'&&!Array.isArray(wert)?wert as Record<string,unknown>:{};
}

function knoten(wert:unknown,geerbt:ReadonlyMap<string,string>):Knoten{
  const raum=new Map(geerbt);
  for(const [name,uri] of Object.entries(objekt(wert))){
    if(typeof uri!=='string')continue;
    if(name==='@_xmlns')raum.set('',uri);
    if(name.startsWith('@_xmlns:'))raum.set(name.slice(8),uri);
  }
  return {wert,raum};
}

function namensTeile(name:string):[string,string]{
  const trenner=name.indexOf(':');
  return trenner<0?['',name]:[name.slice(0,trenner),name.slice(trenner+1)];
}

function elemente(eltern:Knoten|undefined,uri:string,name:string):Knoten[]{
  if(!eltern)return [];
  return Object.entries(objekt(eltern.wert)).flatMap(([tag,wert])=>{
    const [praefix,lokal]=namensTeile(tag);
    if(lokal!==name||tag.startsWith('@_'))return [];
    return (Array.isArray(wert)?wert:[wert]).map(teil=>knoten(teil,eltern.raum))
      .filter(teil=>teil.raum.get(praefix)===uri);
  });
}

function leser(uri:string){
  return (start:Knoten|undefined,...pfad:string[])=>pfad.reduce<Knoten|undefined>((eltern,name)=>{
    const treffer=elemente(eltern,uri,name);
    return treffer.length===1?treffer[0]:undefined;
  },start);
}

function text(teil:Knoten|undefined):string|undefined{
  const wert=typeof teil?.wert==='string'?teil.wert:objekt(teil?.wert)['#text'];
  return typeof wert==='string'?wert.trim()||undefined:undefined;
}

function tagDatum(teil:Knoten|undefined,lese:ReturnType<typeof leser>):string|undefined{
  const wert=text(lese(teil,'Dt'))??text(lese(teil,'DtTm'));
  if(!wert||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(wert))return undefined;
  const tag=wert.slice(0,10);
  const datum=new Date(tag+'T00:00:00Z');
  return Number.isFinite(Date.parse(wert))&&Number.isFinite(datum.valueOf())&&datum.toISOString().slice(0,10)===tag?tag:undefined;
}

function cents(amt:Knoten|undefined,richtung:string|undefined):number|undefined{
  const wert=text(amt);
  if(!wert||!/^\d+(?:\.\d{1,2})?$/.test(wert)||richtung!=='CRDT'&&richtung!=='DBIT')return undefined;
  const [ganz,nachkomma='']=wert.split('.');
  const summe=Number(ganz)*100+Number(nachkomma.padEnd(2,'0'));
  return Number.isSafeInteger(summe)?(richtung==='DBIT'&&summe!==0?-summe:summe):undefined;
}

function waehrung(amt:Knoten|undefined):string|undefined{
  const wert=objekt(amt?.wert)['@_Ccy'];
  return typeof wert==='string'&&/^[A-Z]{3}$/.test(wert)?wert:undefined;
}

export function leseCamt053(bytes:Uint8Array):CamtAuszug{
  const auszug:CamtAuszug={kopf:{},zeilen:[],fehler:[]};
  const formatFehlt=(code:CamtFehler['code']):CamtAuszug=>({...auszug,fehler:[{zeile:1,feld:'format',code}]});
  let parsed:Record<string,unknown>;
  try{
    const xml=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    if(/<!\s*(?:DOCTYPE|ENTITY)\b/iu.test(xml)||/<\?xml[^>]*encoding\s*=\s*["'](?!utf-?8["'])/iu.test(xml)
      ||XMLValidator.validate(xml)!==true)return formatFehlt('FORMAT_UNBEKANNT');
    parsed=objekt(new XMLParser({
      ignoreAttributes:false,ignoreDeclaration:true,parseTagValue:false,parseAttributeValue:false,
    }).parse(xml));
  }catch{return formatFehlt('FORMAT_UNBEKANNT');}

  const wurzeln=Object.entries(parsed);
  if(wurzeln.length!==1)return formatFehlt('FORMAT_UNBEKANNT');
  const [wurzelName,wert]=wurzeln[0];
  const [praefix,lokal]=namensTeile(wurzelName);
  if(lokal!=='Document')return formatFehlt('FORMAT_UNBEKANNT');
  const wurzel=knoten(wert,new Map());
  const uri=wurzel.raum.get(praefix);
  const version=versions.find(kennung=>uri===namespacePrefix+kennung);
  if(!uri||!version)return formatFehlt('CAMT_VERSION_UNBEKANNT');
  const lese=leser(uri);
  const stmt=lese(wurzel,'BkToCstmrStmt','Stmt');
  const auszugId=text(lese(stmt,'Id'));
  if(!stmt||!auszugId)return formatFehlt('FORMAT_UNBEKANNT');
  auszug.formatVersion=version;
  auszug.kopf.auszugId=auszugId;

  const wertefehler=(feld:Felder,zeile=1)=>auszug.fehler.push({zeile,feld,code:'WERT_UNGUELTIG'});
  const salden=elemente(stmt,uri,'Bal');
  for(const [kennung,betrag,datum] of [['OPBD','anfangCents','von'],['CLBD','endeCents','bis']] as const){
    const treffer=salden.filter(saldo=>text(lese(saldo,'Tp','CdOrPrtry','Cd'))===kennung);
    if(!treffer.length)continue;
    if(treffer.length!==1){wertefehler('satzart');continue;}
    const saldo=treffer[0];
    const amt=lese(saldo,'Amt');
    const wert=cents(amt,text(lese(saldo,'CdtDbtInd')));
    const code=waehrung(amt);
    if(!code||auszug.kopf.waehrung&&auszug.kopf.waehrung!==code){wertefehler('waehrung');continue;}
    if(wert===undefined){wertefehler('betrag');continue;}
    auszug.kopf.waehrung=code;
    auszug.kopf[betrag]=wert;
    const datumsKnoten=lese(saldo,'Dt');
    const tag=tagDatum(datumsKnoten,lese);
    if(tag)auszug.kopf[datum]=tag;
    else if(datumsKnoten)wertefehler('buchungstag');
  }

  elemente(stmt,uri,'Ntry').forEach((eintrag,index)=>{
    const zeile=index+1;
    const richtung=text(lese(eintrag,'CdtDbtInd'));
    const amt=lese(eintrag,'Amt');
    const betragCents=cents(amt,richtung);
    const code=waehrung(amt);
    const buchungstag=tagDatum(lese(eintrag,'BookgDt'),lese);
    const valutaKnoten=lese(eintrag,'ValDt');
    const valuta=tagDatum(valutaKnoten,lese);
    if(!betragCents){wertefehler('betrag',zeile);return;}
    if(!code){wertefehler('waehrung',zeile);return;}
    if(!buchungstag){wertefehler('buchungstag',zeile);return;}
    if(valutaKnoten&&!valuta){wertefehler('valuta',zeile);return;}
    const details=elemente(eintrag,uri,'NtryDtls');
    const transaktionen=elemente(details[0],uri,'TxDtls');
    if(details.length>1||transaktionen.length>1){wertefehler('satzart',zeile);return;}
    const tx=transaktionen[0];
    const transaktionsRef=text(lese(eintrag,'AcctSvcrRef'))??text(lese(tx,'Refs','AcctSvcrRef'))??text(lese(eintrag,'NtryRef'));
    const zweck=elemente(lese(tx,'RmtInf')??lese(eintrag,'RmtInf'),uri,'Ustrd').flatMap(teil=>text(teil)??[]).join(' ');
    const beteiligte=lese(tx,'RltdPties')??lese(eintrag,'RltdPties');
    const partei=richtung==='CRDT'?'Dbtr':'Cdtr';
    const gegenpartei=text(lese(beteiligte,partei,'Pty','Nm'))??text(lese(beteiligte,partei,'Nm'));
    const iban=text(lese(beteiligte,partei+'Acct','Id','IBAN'));
    auszug.zeilen.push({
      zeile,art:'umsatz',buchungstag,betragCents,waehrung:code,
      ...(valuta&&{valuta}),...(transaktionsRef&&{transaktionsRef}),
      ...(zweck&&{verwendungszweck:zweck}),...(gegenpartei&&{gegenpartei}),...(iban&&{iban}),
    });
  });
  return auszug;
}
