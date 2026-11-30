// @vitest-environment node
import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {leseCamt053} from './camt053';

const original=readFileSync(new URL('./__fixtures__/TEST-AUSZUG-NOV-camt.xml',import.meta.url),'utf8');
const lese=(xml=original)=>leseCamt053(new TextEncoder().encode(xml));

describe('camt.053 Kontoauszug',()=>{
  it('liest Salden, Buchungsdatum und optionale Gegenpartei aus .001.08',()=>{
    const auszug=lese();
    expect(auszug.fehler).toEqual([]);
    expect(auszug.formatVersion).toBe('001.08');
    expect(auszug.kopf).toEqual({
      auszugId:'TEST-AUSZUG-NOV',anfangCents:100000,endeCents:125700,
      waehrung:'EUR',von:'2026-11-01',bis:'2026-11-30',
    });
    expect(auszug.zeilen.map(({betragCents,transaktionsRef})=>[betragCents,transaktionsRef])).toEqual([
      [12000,'TEST-B1'],[10000,'TEST-B2'],[11700,'TEST-B3'],[-8000,'TEST-B4'],
    ]);
    expect(auszug.zeilen[0]).toMatchObject({
      gegenpartei:'TEST Müller & Söhne',iban:'DE00000000000000000000',verwendungszweck:'TEST-R-A',
    });
    expect(auszug.zeilen[1].verwendungszweck).toBe('TEST-R-B + TEST-R-C');
    expect(auszug.zeilen[2].buchungstag).toBe('2026-11-14');
    expect(auszug.zeilen[3]).toMatchObject({
      buchungstag:'2026-11-30',valuta:'2026-12-01',gegenpartei:'TEST Lieferant',waehrung:'EUR',
    });
  });

  it('liest .001.02 mit Präfix und direktem Parteinamen',()=>{
    const aelter=original.replace('001.08','001.02').replace('xmlns=','xmlns:iso=')
      .replaceAll('<Pty>','').replaceAll('</Pty>','').replace(/<(\/?)([A-Za-z][A-Za-z0-9]*)(?=[\s>])/g,'<$1iso:$2');
    const auszug=lese(aelter);
    expect(auszug.fehler).toEqual([]);
    expect(auszug.formatVersion).toBe('001.02');
    expect(auszug.zeilen).toEqual(lese().zeilen);
  });

  it('meldet eine unerkannte Formatversion ausdrücklich',()=>{
    expect(lese(original.replace('001.08','001.09'))).toEqual({
      kopf:{},zeilen:[],fehler:[{zeile:1,feld:'format',code:'CAMT_VERSION_UNBEKANNT'}],
    });
  });

  it('meldet ungültige Beträge und Kalenderdaten mit der betroffenen Zeile',()=>{
    const auszug=lese(original.replace('120.00','12.005').replace('2026-11-14T','2026-11-31T'));
    expect(auszug.zeilen.map(zeile=>zeile.zeile)).toEqual([2,4]);
    expect(auszug.fehler).toEqual([
      {zeile:1,feld:'betrag',code:'WERT_UNGUELTIG'},
      {zeile:3,feld:'buchungstag',code:'WERT_UNGUELTIG'},
    ]);
  });

  it.each([
    ['Transaktionsdetails','</TxDtls>','<TxDtls><RmtInf><Ustrd>TEST Zusatz</Ustrd></RmtInf></TxDtls>'],
    ['Detailblöcken','</NtryDtls>','<NtryDtls><TxDtls/></NtryDtls>'],
  ])('meldet eine Buchung mit mehreren %s als ungültig',(_name,ende,zusatz)=>{
    const auszug=lese(original.replace(ende,ende+zusatz));
    expect(auszug.zeilen.map(zeile=>zeile.zeile)).toEqual([2,3,4]);
    expect(auszug.fehler).toEqual([{zeile:1,feld:'satzart',code:'WERT_UNGUELTIG'}]);
  });

  it('übernimmt keinen Verwendungszweck aus einem fremden Namensraum',()=>{
    const mitFremdemElement=original.replace('<Ustrd>TEST-R-A</Ustrd>',
      '<Ustrd xmlns="urn:example:fremd">TEST Fremddaten</Ustrd>');
    const auszug=lese(mitFremdemElement);
    expect(auszug.fehler).toEqual([]);
    expect(auszug.zeilen[0].verwendungszweck).toBeUndefined();
  });
});
