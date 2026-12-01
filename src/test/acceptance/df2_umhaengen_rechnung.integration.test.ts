// @vitest-environment node
import {createHash,randomUUID} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import {beforeAll,expect,it,vi} from 'vitest';

const tenant=vi.hoisted(()=>'TEST-ablauf-'+globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant',()=>({KREILE_TENANT_SLUG:tenant}));

import {createFixture,full,sql,withSession} from '../../../e2e/ablauf/replayHarness';
import {createCustomerAction} from '@/app/actions/customers.actions';
import {assignIntakeCustomerAction,changeIncomingInvoiceStatusAction,clarifyIncomingInvoiceAction,finishIntakeFileAction,getIncomingInvoiceAction,prepareIntakeFileAction,saveIncomingInvoiceAction,setIntakeNoBusinessAction} from '@/app/actions/eingang.actions';
import {leseObjektVerlaufAction} from '@/app/actions/logging.actions';
import {createAdminClient} from '@/lib/supabase/admin';
import {ACTOR_COPY} from '@/ui/allgemeinCopy';
import {eingangCopy} from '@/ui/eingangCopy';

let lieferantA:string,lieferantB:string,kunde:string;

beforeAll(async()=>{
 const entities=await withSession(full,async()=>{
  const suppliers=[];
  for(const name of ['A','B'])suppliers.push(await createCustomerAction({clientEventId:randomUUID(),customerType:'lieferant',companyName:`TEST DF2 ${name}`,country:'DE'}));
  const customer=await createCustomerAction({clientEventId:randomUUID(),customerType:'privat',firstName:'TEST',lastName:'DF2',phone:'+49 711 5550909',country:'DE'});
  return [...suppliers,customer];
 });
 [lieferantA,lieferantB,kunde]=entities.map(result=>{
  if(result.code!=='OK')throw Error(`TEST_DF2_CUSTOMER:${result.code}`);
  return result.customer.id;
 });
 await sql`INSERT INTO public.tenant_features(tenant,feature_id,enabled) VALUES (${tenant},'E04',false)
  ON CONFLICT (tenant,feature_id) DO UPDATE SET enabled=false`;
});

async function eingang(status:'offen'|'unklar'='offen'){
 const itemId=randomUUID(),fileId=randomUUID(),dateiname='TEST-DF2.pdf',pdf=await PDFDocument.create();
 pdf.addPage().drawText(`TEST DF2 ${itemId}`);
 const bytes=await pdf.save();
 const grant=await withSession(full,()=>prepareIntakeFileAction({itemId,fileId,name:dateiname,mime:'application/pdf',
  bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}));
 if(grant.code!=='OK'||!grant.upload)throw Error('TEST_DF2_UPLOAD');
 expect((await createAdminClient().storage.from(grant.upload.bucket).uploadToSignedUrl(grant.upload.path,grant.upload.token,bytes,
  {contentType:'application/pdf',upsert:false})).error).toBeNull();
 expect(await withSession(full,()=>finishIntakeFileAction(fileId),true)).toMatchObject({code:'OK'});
 const view=await withSession(full,()=>getIncomingInvoiceAction({id:itemId,fileId}));
 if(view.code!=='OK')throw Error(`TEST_DF2_READ:${view.code}`);
 const saved=await withSession(full,()=>saveIncomingInvoiceAction({itemId,fileId,version:view.view.item.version,clientKey:randomUUID(),
  fields:{lieferantId:lieferantA,nummer:`TEST-${itemId}`,datum:'2026-11-27',netto:'10,00',ust:'0,00',brutto:'10,00',faelligAm:'2026-12-15',iban:'',ibanGeprueft:false},
  status,paidDate:null,proofFileId:null,duplicateId:null,duplicateReason:null,unclearReason:status==='unklar'?'TEST Rechnung klären':null}));
 if(saved.code!=='OK')throw Error(`TEST_DF2_INVOICE:${saved.code}`);
 return {itemId,fileId,dateiname,invoice:saved.invoice};
}

async function stand(itemId:string){
 const [row]=await sql<{kunde_id:string|null;vorgang_id:string|null;version:number}[]>`
   SELECT kunde_id,vorgang_id,version FROM public.intake_item WHERE tenant_id=${tenant} AND id=${itemId}::uuid`;
 return row;
}

it.each(['lieferant','kunde','bezahlt'] as const)('hält Eingang und Rechnung beim Umhängen zusammen · %s',async fall=>{
 const {itemId,fileId,dateiname,invoice}=await eingang();
 if(fall==='bezahlt')expect(await withSession(full,()=>changeIncomingInvoiceStatusAction({invoiceId:invoice.id,version:invoice.version,clientKey:randomUUID(),
  result:'bezahlt',paidDate:'2026-11-27',proofFileId:fileId,duplicateId:null,reason:null,fields:null}))).toMatchObject({code:'OK'});
 const vorher=await stand(itemId);
 const command={itemId,version:vorher.version,customerId:fall==='kunde'?kunde:lieferantB,mode:'move' as const,clientEventId:randomUUID()};
 const result=await withSession(full,()=>assignIntakeCustomerAction(command));
 if(fall==='lieferant'){
  expect(result).toMatchObject({code:'OK',replayed:false});
  expect(await withSession(full,()=>assignIntakeCustomerAction(command))).toMatchObject({code:'OK',replayed:true});
  expect(await stand(itemId)).toEqual({...vorher,kunde_id:lieferantB,version:vorher.version+1,vorgang_id:invoice.id});
 }else{
  expect(result).toMatchObject({code:'CONFLICT',message:fall==='kunde'?eingangCopy.umhaengenRechnungKunde(dateiname,invoice.nummer_intern):expect.stringContaining(invoice.nummer_intern)});
  expect(await stand(itemId)).toEqual(vorher);
 }
 expect(await sql`SELECT lieferant_id FROM public.supplier_invoice WHERE tenant_id=${tenant} AND id=${invoice.id}::uuid`)
  .toEqual([{lieferant_id:fall==='lieferant'?lieferantB:lieferantA}]);
 const events=await sql`SELECT id FROM public.intake_event WHERE tenant_id=${tenant} AND item_id=${itemId}::uuid AND nachher->>'command'='rechnung.lieferant'`;
 expect(events).toHaveLength(fall==='lieferant'?1:0);
});

it('gibt das Umhängen an einen Kunden nach der Ungültigerklärung der verknüpften Rechnung frei',async()=>{
 const {itemId,invoice}=await eingang('unklar');
 const vorher=await stand(itemId);
 expect(vorher.vorgang_id).toBe(invoice.id);
 const clientKey=randomUUID(), grund='TEST ungültiger Beleg';
 expect(await withSession(full,()=>clarifyIncomingInvoiceAction({invoiceId:invoice.id,version:invoice.version,clientKey,
  result:'ungueltig',reason:grund,paidDate:null,proofFileId:null,duplicateId:null,fields:null}))).toMatchObject({code:'OK'});
 const [{id}]=await sql<{id:string}[]>`SELECT id::text FROM public.intake_event
  WHERE tenant_id=${tenant} AND item_id=${itemId}::uuid AND befehl_id=${clientKey}::uuid`;
 const bezug={typ:'eingang',id:itemId};
 expect(await withSession(full,()=>leseObjektVerlaufAction(bezug))).toMatchObject({code:'OK',zeilen:expect.arrayContaining([
  expect.objectContaining({id,text:'Rechnung geklärt',grund}),
 ])});
 const mitBuchhaltung=await createFixture(['eingang','buchhaltung']);
 expect(await withSession(mitBuchhaltung,()=>leseObjektVerlaufAction(bezug))).toMatchObject({code:'OK',zeilen:expect.arrayContaining([
  expect.objectContaining({id,text:'Rechnung geklärt',grund}),
 ])});
 const mitPreisrecht=await createFixture(['eingang','preise']);
 expect(await withSession(mitPreisrecht,()=>leseObjektVerlaufAction(bezug))).toMatchObject({code:'OK',zeilen:expect.arrayContaining([
  expect.objectContaining({id,text:ACTOR_COPY.objektVerlaufNeutral,grund:null}),
 ])});
 const geklaert=await stand(itemId);
 expect(await withSession(full,()=>assignIntakeCustomerAction({
  itemId,version:geklaert.version,customerId:kunde,mode:'move',clientEventId:randomUUID(),
 }))).toMatchObject({code:'OK'});
 expect(await stand(itemId)).toMatchObject({kunde_id:kunde,vorgang_id:null});
 expect(await sql`SELECT lieferant_id,zahlstatus FROM public.supplier_invoice WHERE tenant_id=${tenant} AND id=${invoice.id}::uuid`)
  .toEqual([{lieferant_id:lieferantA,zahlstatus:'ungueltig'}]);
});

it('hält Rechnungssperren ein und schützt Rechnungsnummer und Originaldateiname getrennt',async()=>{
 const {itemId,dateiname,invoice}=await eingang();
 await sql`UPDATE public.intake_item SET kanal='mail',einsatz='offen'
  WHERE tenant_id=${tenant} AND id=${itemId}::uuid`;
 const vorher=await stand(itemId);
 const ohneBuchhaltung=await createFixture(['eingang','kunden','mails']);
 const ohneOriginalrecht=await createFixture(['eingang','kunden','buchhaltung']);
 const umhaengen={itemId,version:vorher.version,mode:'move' as const};
 const konfliktKunde=await withSession(ohneBuchhaltung,()=>assignIntakeCustomerAction({...umhaengen,customerId:kunde,clientEventId:randomUUID()}));
 const konfliktLieferant=await withSession(ohneBuchhaltung,()=>assignIntakeCustomerAction({...umhaengen,customerId:lieferantB,clientEventId:randomUUID()}));
 const konfliktKeinVorgang=await withSession(ohneBuchhaltung,()=>setIntakeNoBusinessAction({
  itemId,version:vorher.version,clientEventId:randomUUID(),reason:'info',
 }));
 for(const konflikt of [konfliktKunde,konfliktLieferant,konfliktKeinVorgang]){
  expect(konflikt).toMatchObject({code:'CONFLICT'});
  expect(JSON.stringify(konflikt)).not.toContain(invoice.nummer_intern);
  expect(JSON.stringify(konflikt)).not.toContain(dateiname);
 }
 const konfliktOhneOriginal=await withSession(ohneOriginalrecht,()=>assignIntakeCustomerAction({...umhaengen,customerId:kunde,clientEventId:randomUUID()}));
 expect(konfliktOhneOriginal).toMatchObject({code:'CONFLICT',message:expect.stringContaining(invoice.nummer_intern)});
 expect(JSON.stringify(konfliktOhneOriginal)).not.toContain(dateiname);
 expect(await stand(itemId)).toEqual(vorher);
 expect(await sql`SELECT lieferant_id FROM public.supplier_invoice WHERE tenant_id=${tenant} AND id=${invoice.id}::uuid`)
  .toEqual([{lieferant_id:lieferantA}]);
});

it('sperrt Kein Vorgang auch am Altstand ohne Link und gibt ihn nach der Klärung frei',async()=>{
 const {itemId,invoice}=await eingang('unklar');
 const {itemId:originalId}=await eingang();
 await sql`UPDATE public.intake_item SET einsatz='offen',anliegen=ARRAY['kontakt'],anliegen_offen=ARRAY['kontakt'],vorgang_art=NULL,vorgang_id=NULL
  WHERE tenant_id=${tenant} AND id=${itemId}::uuid`;
 const vorher=await stand(itemId);
 const noBusiness={itemId,version:vorher.version,clientEventId:randomUUID(),reason:'doppelt' as const,originalId};
 expect(await withSession(full,()=>setIntakeNoBusinessAction(noBusiness)))
  .toMatchObject({code:'CONFLICT',message:eingangCopy.keinVorgangMitRechnung(invoice.nummer_intern)});
 expect(await stand(itemId)).toEqual(vorher);
 expect(await withSession(full,()=>clarifyIncomingInvoiceAction({invoiceId:invoice.id,version:invoice.version,clientKey:randomUUID(),
  result:'ungueltig',reason:'TEST ungültiger Beleg',paidDate:null,proofFileId:null,duplicateId:null,fields:null}))).toMatchObject({code:'OK'});
 const geklaert=await stand(itemId);
 expect(await withSession(full,()=>setIntakeNoBusinessAction({...noBusiness,version:geklaert.version}))).toEqual({code:'OK'});
});
