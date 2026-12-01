// @vitest-environment node
import {createHash,randomUUID} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import {beforeAll,expect,it,vi} from 'vitest';

const tenant=vi.hoisted(()=>'TEST-ablauf-'+globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant',()=>({KREILE_TENANT_SLUG:tenant}));

import {createFixture,full,sql,withSession} from '../../../e2e/ablauf/replayHarness';
import {createCustomerAction} from '@/app/actions/customers.actions';
import {changeIncomingInvoiceStatusAction,finishIntakeFileAction,getIncomingInvoiceAction,getIntakeTaskAction,prepareIntakeFileAction,saveIncomingInvoiceAction} from '@/app/actions/eingang.actions';
import {resolveAuthorization} from '@/lib/server/authorization';
import {withPrivilegedTenantTransaction} from '@/lib/server/privilegedDb';
import {createAdminClient} from '@/lib/supabase/admin';
import {readCustomerProfile} from '@/modules/customers/server-public';
import {leseLieferantenbelegFuerLagerInTransaction,leseLieferantenbelegeFuerLagerInTransaction,readInvoiceTaskContext,recordIntakeTaskEffect,setzeLieferantAmEingangInTransaction} from '@/modules/eingang/server-public';
import {resolveInvoiceClarificationTask} from '@/modules/tasks/server-public';
import type {InvoiceSaveInput} from '@/modules/eingang/public';
import {eingangCopy} from '@/ui/eingangCopy';
import {FINANCIAL_ACCESS_COPY} from '@/ui/financialAccessCopy';

let lieferantId:string;

beforeAll(async()=>{
 await sql`INSERT INTO public.tenant_features(tenant,feature_id,enabled) VALUES (${tenant},'E04',false)
  ON CONFLICT (tenant,feature_id) DO UPDATE SET enabled=false`;
 const lieferant=await withSession(full,()=>createCustomerAction({clientEventId:randomUUID(),customerType:'lieferant',
  companyName:'TEST I3 Lieferant',vatId:'DE900000093',country:'DE'}));
 if(lieferant.code!=='OK')throw Error('TEST_I3_LIEFERANT:'+lieferant.code);
 lieferantId=lieferant.customer.id;
});

it.each([0,1,200])('liest %i gespeicherte Lieferpositionen und den berichtigten Kopf in Originalreihenfolge',async(anzahl)=>{
 await sql`UPDATE public.tenant_features SET enabled=false WHERE tenant=${tenant} AND feature_id='E04'`;
 const itemId=randomUUID(),fileId=randomUUID(),pdf=await PDFDocument.create();
 pdf.addPage().drawText('TEST Lieferschein '+anzahl);
 const bytes=await pdf.save(),sha256=createHash('sha256').update(bytes).digest('hex');
 const grant=await withSession(full,()=>prepareIntakeFileAction({itemId,fileId,
  name:'TEST_I3_Lieferschein.pdf',mime:'application/pdf',bytes:bytes.length,sha256}));
 if(grant.code!=='OK'||!grant.upload)throw Error('TEST_I3_UPLOAD');
 expect((await createAdminClient().storage.from(grant.upload.bucket)
  .uploadToSignedUrl(grant.upload.path,grant.upload.token,bytes,{contentType:'application/pdf',upsert:false})).error).toBeNull();
 expect(await withSession(full,()=>finishIntakeFileAction(fileId),true)).toMatchObject({code:'OK'});

 // Isolierte TEST-Erkennungswerte zur Lesegrenze. Upload, Originalbeleg und Leser bleiben echt.
 await sql`UPDATE public.intake_item SET anliegen=ARRAY['lieferschein'],kunde_id=${lieferantId},zuordnung='hand'
  WHERE tenant_id=${tenant} AND id=${itemId}`;
 await sql`INSERT INTO public.intake_suggestion(tenant_id,item_id,file_id,feld,wert,sicherheit,sicherheit_wert,status)
  VALUES (${tenant},${itemId},${fileId},'beleg.nummer',to_jsonb('TEST zuerst'::text),'sicher',0.98,'offen'),
   (${tenant},${itemId},${fileId},'beleg.nummer',to_jsonb('TEST berichtigt'::text),'vorschlag',NULL,'uebernommen'),
   (${tenant},${itemId},${fileId},'beleg.datum',to_jsonb('2026-11-28'::text),'sicher',1,'offen')`;
 await sql`INSERT INTO public.intake_suggestion(tenant_id,item_id,file_id,feld,wert,sicherheit,sicherheit_wert,status)
  SELECT ${tenant},${itemId}::uuid,${fileId}::uuid,'position',jsonb_build_object('positionKey','p'||nummer,
   'bezeichnung','TEST Teil '||nummer,'menge','2.5','ean','ungültig'),'sicher',0.98,'offen'
  FROM generate_series(${anzahl}::integer,1,-1) nummer`;
 await sql`UPDATE public.tenant_features SET enabled=true WHERE tenant=${tenant} AND feature_id='E04'`;

 const session=await withSession(full,resolveAuthorization);
 if(!session.ok)throw Error('TEST_I3_AUTH');
 const auth=session.data;
 const read=()=>withPrivilegedTenantTransaction(auth,tx=>leseLieferantenbelegFuerLagerInTransaction(tx,auth,itemId));
 const beleg=await read();
 expect(beleg).toMatchObject({itemId,fileId,dokumentSha256:sha256,belegart:'lieferschein',belegnummer:'TEST berichtigt',
  belegdatum:'2026-11-28',lieferantId,lieferantSicherheit:1,erkennungFertig:true,gueltig:true});
 expect(beleg?.positionen.map(position=>position.positionKey)).toEqual(Array.from({length:anzahl},(_,i)=>'p'+(i+1)));
 if(anzahl>0)expect(beleg?.positionen[0]).toMatchObject({bezeichnung:'TEST Teil 1',menge:'2.5',ean:null,sicherheit:0.98});
 if(anzahl===1){
  await sql`UPDATE public.intake_file SET erkennung_status='laeuft' WHERE tenant_id=${tenant} AND id=${fileId}`;
  await sql`UPDATE public.intake_item SET einsatz_aktion='kein_gv' WHERE tenant_id=${tenant} AND id=${itemId}`;
  expect(await read()).toMatchObject({fileId,erkennungFertig:false,gueltig:false});
  await sql`UPDATE public.intake_item SET anliegen=ARRAY['kontakt'] WHERE tenant_id=${tenant} AND id=${itemId}`;
  expect(await read()).toMatchObject({fileId,belegart:'lieferschein'});
  await sql`UPDATE public.intake_suggestion SET status='verworfen'
   WHERE tenant_id=${tenant} AND item_id=${itemId} AND file_id=${fileId} AND feld='beleg.nummer'`;
  expect(await read()).toBeNull();
  await sql`UPDATE public.intake_item SET anliegen=ARRAY['rechnung'] WHERE tenant_id=${tenant} AND id=${itemId}`;
  await sql`INSERT INTO public.intake_suggestion(tenant_id,item_id,file_id,feld,wert,sicherheit,sicherheit_wert,status)
   VALUES (${tenant},${itemId},${fileId},'rechnung.nummer',to_jsonb('TEST-RE-03'::text),'sicher',1,'offen'),
    (${tenant},${itemId},${fileId},'lieferscheinnummer',to_jsonb('TEST-LS-03'::text),'sicher',1,'offen')`;
  expect(await read()).toMatchObject({fileId,belegart:'lieferantenrechnung',belegnummer:'TEST-RE-03',rechnungId:null,
   bezug:{lieferscheinNummern:['TEST-LS-03']}});
 }
});

it('wechselt Lieferanten nur für offene oder unklare Rechnungen im Rechnungskern',async()=>{
 await sql`UPDATE public.tenant_features SET enabled=false WHERE tenant=${tenant} AND feature_id='E04'`;
 const lieferanten=await Promise.all(['B','C'].map(kennung=>withSession(full,()=>createCustomerAction({clientEventId:randomUUID(),
  customerType:'lieferant',companyName:'TEST I3 Rechnung '+kennung,country:'DE'}))));
 const [b,c]=lieferanten;
 if(b.code!=='OK'||c.code!=='OK')throw Error('TEST_I3_LIEFERANT_ANLAGE');
 const itemId=randomUUID(),nummer='TEST-I3-'+randomUUID().slice(0,8);
 const dateien:string[]=[];
 for(const bezeichnung of ['Hauptrechnung','Nebenrechnung','Ohne Lieferant','Doppelte Rechnung','Lieferschein','Erkannte Rechnung']){
  const fileId=randomUUID(),pdf=await PDFDocument.create();
  pdf.addPage().drawText('TEST '+bezeichnung);
  const bytes=await pdf.save();
  const grant=await withSession(full,()=>prepareIntakeFileAction({itemId,fileId,name:bezeichnung+'.pdf',mime:'application/pdf',
   bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}));
  if(grant.code!=='OK'||!grant.upload)throw Error('TEST_I3_RECHNUNG_UPLOAD');
  expect((await createAdminClient().storage.from(grant.upload.bucket).uploadToSignedUrl(grant.upload.path,grant.upload.token,bytes,
   {contentType:'application/pdf',upsert:false})).error).toBeNull();
  expect(await withSession(full,()=>finishIntakeFileAction(fileId),true)).toMatchObject({code:'OK'});
  dateien.push(fileId);
 }
 async function rechnungSpeichern(fileId:string,supplierId:string,status:InvoiceSaveInput['status'],duplicateId:string|null=null){
  const read=await withSession(full,()=>getIncomingInvoiceAction({id:itemId,fileId}));
  if(read.code!=='OK')throw Error('TEST_I3_RECHNUNG_LESEN:'+read.code);
  const saved=await withSession(full,()=>saveIncomingInvoiceAction({itemId,fileId,version:read.view.item.version,clientKey:randomUUID(),
   fields:{lieferantId:supplierId,nummer:supplierId?nummer:nummer+'-OHNE',datum:'2026-11-27',netto:'10,00',ust:'0,00',brutto:'10,00',faelligAm:'2026-12-15',iban:'',ibanGeprueft:false},
   status,paidDate:null,proofFileId:null,duplicateId,duplicateReason:null,unclearReason:status==='unklar'?'TEST Beleg unklar':null}));
  if(saved.code!=='OK')throw Error('TEST_I3_RECHNUNG_SPEICHERN:'+saved.code);
  return saved.invoice;
 }
 const haupt=await rechnungSpeichern(dateien[0],lieferantId,'offen');
 const neben=await rechnungSpeichern(dateien[1],b.customer.id,'unklar');
 const session=await withSession(full,resolveAuthorization);
 if(!session.ok)throw Error('TEST_I3_RECHNUNG_AUTH');
 const auth=session.data;
 const lieferschein=dateien[4];
 await sql`UPDATE public.intake_item SET anliegen=ARRAY['rechnung'],kanal='mail',
  graph_message_id=${'TEST-i3-'+itemId},absender_adresse='test-i3@example.invalid'
  WHERE tenant_id=${tenant} AND id=${itemId}::uuid`;
 await sql`INSERT INTO public.intake_suggestion(tenant_id,item_id,file_id,feld,wert,sicherheit,sicherheit_wert,status)
  VALUES (${tenant},${itemId},${lieferschein},'lieferscheinnummer',to_jsonb('TEST-LS-CHEM'::text),'sicher',1,'offen'),
   (${tenant},${itemId},${dateien[5]},'rechnung.nummer',to_jsonb('TEST-RE-OFFEN'::text),'sicher',1,'offen'),
   (${tenant},${itemId},${dateien[5]},'lieferscheinnummer',to_jsonb('TEST-LS-CHEM'::text),'sicher',1,'offen')`;
 const fachdateien=[dateien[0],dateien[1],lieferschein];
 for(const [index,fileId] of fachdateien.entries()){
  await sql`INSERT INTO public.intake_suggestion(tenant_id,item_id,file_id,feld,wert,sicherheit,sicherheit_wert,status)
   VALUES (${tenant},${itemId},${fileId},'position',jsonb_build_object('positionKey','p1',
    'bezeichnung',${'TEST Teil '+index}::text),'sicher',1,'offen')`;
 }
 const belege=await withPrivilegedTenantTransaction(auth,tx=>leseLieferantenbelegeFuerLagerInTransaction(tx,auth,itemId));
 expect(belege).toHaveLength(3);
 fachdateien.forEach((fileId,index)=>{
  expect(belege.find(beleg=>beleg.fileId===fileId)).toMatchObject({
   rechnungId:[haupt.id,neben.id,null][index],belegart:index===2?'lieferschein':'lieferantenrechnung',
   seiten:null,positionen:[{positionKey:'p1',bezeichnung:'TEST Teil '+index}],
  });
 });
 expect(await withPrivilegedTenantTransaction(auth,
  tx=>leseLieferantenbelegFuerLagerInTransaction(tx,auth,itemId,{fileId:lieferschein,seiten:null})))
  .toMatchObject({fileId:lieferschein,belegnummer:'TEST-LS-CHEM'});
 await sql`UPDATE public.intake_item SET anliegen=ARRAY['rechnung'],kanal='datei',
  graph_message_id=NULL,absender_adresse=NULL WHERE tenant_id=${tenant} AND id=${itemId}::uuid`;
 const ohneLieferant=await rechnungSpeichern(dateien[2],'','offen');
 const doppelt=await rechnungSpeichern(dateien[3],lieferantId,'doppelt',haupt.id);
 const taskId=neben.aufgabe_id;
 if(!taskId)throw Error('TEST_I3_KLAERAUFGABE_FEHLT');
 const deps:Parameters<typeof setzeLieferantAmEingangInTransaction>[4]={readCustomer:readCustomerProfile,
  resolveTask:(tx,actor,input)=>resolveInvoiceClarificationTask(tx,actor,input,{
   readInvoice:(locked,login,id)=>readInvoiceTaskContext(locked,login,id,readCustomerProfile),
   effect:(locked,login,effect)=>recordIntakeTaskEffect(locked,login,effect,readCustomerProfile),
  })};
 const setze=(supplierId:string,rechnungId?:string,actor=auth)=>withPrivilegedTenantTransaction(actor,
  tx=>setzeLieferantAmEingangInTransaction(tx,actor,itemId,supplierId,deps,rechnungId));
 const lager=await withSession(await createFixture(['eingang'],'werkstatt'),resolveAuthorization);
 if(!lager.ok)throw Error('TEST_I3_LAGER_AUTH');
 await expect(setze(c.customer.id,haupt.id,lager.data)).rejects.toMatchObject({result:{code:'FORBIDDEN',message:FINANCIAL_ACCESS_COPY.bookkeepingMissing}});
 await expect(setze(c.customer.id,doppelt.id)).rejects.toMatchObject({result:{code:'CONFLICT',message:eingangCopy.rechnungLieferantFest(doppelt.nummer_intern,'doppelt')}});
 await expect(setze(c.customer.id)).rejects.toThrow('CONFLICT');
 await expect(setze(c.customer.id,randomUUID())).rejects.toThrow('CONFLICT');
 await expect(setze(b.customer.id,haupt.id)).rejects.toThrow('CONFLICT');
 await setze(c.customer.id,neben.id);
 await setze(c.customer.id,neben.id);
 expect(await withSession(full,()=>getIncomingInvoiceAction({id:neben.id}))).toMatchObject({code:'OK',view:{invoice:{
  lieferant_id:c.customer.id,version:neben.version+1,zahlstatus:'unklar',unklar_grund:'TEST Beleg unklar',aufgabe_id:neben.aufgabe_id}}});
 expect(await withSession(full,()=>getIntakeTaskAction({taskId}))).toMatchObject({code:'OK',task:{status:'offen'}});
 expect(await withSession(full,()=>getIncomingInvoiceAction({id:haupt.id}))).toMatchObject({code:'OK',view:{invoice:{
  lieferant_id:lieferantId,version:haupt.version,zahlstatus:'offen'}}});
 expect(await sql`SELECT kunde_id,vorgang_id FROM public.intake_item WHERE tenant_id=${tenant} AND id=${itemId}::uuid`)
  .toEqual([{kunde_id:lieferantId,vorgang_id:haupt.id}]);
 const rechnungsereignisse=(id:string)=>sql`SELECT von,vorher->>'lieferant_id' AS davor,nachher->'invoice'->>'lieferant_id' AS danach
  FROM public.intake_event WHERE tenant_id=${tenant} AND item_id=${itemId}::uuid AND art='einsatz'
   AND nachher->>'command'='rechnung.lieferant' AND nachher->>'invoiceId'=${id}`;
 expect(await rechnungsereignisse(neben.id)).toEqual([{von:full.actorId,davor:b.customer.id,danach:c.customer.id}]);
 const leser=await withSession(await createFixture([],'readonly'),resolveAuthorization);
 if(!leser.ok)throw Error('TEST_I3_NUR_LESER');
 const leserRechte=leser.data;
 await expect(setze(b.customer.id,neben.id,leserRechte)).rejects.toThrow('FORBIDDEN');
 await setze(b.customer.id,haupt.id);
 expect(await withSession(full,()=>getIncomingInvoiceAction({id:haupt.id}))).toMatchObject({code:'OK',view:{invoice:{
  lieferant_id:b.customer.id,version:haupt.version+1,zahlstatus:'offen'}}});
 expect(await sql`SELECT kunde_id,vorgang_id FROM public.intake_item WHERE tenant_id=${tenant} AND id=${itemId}::uuid`)
  .toEqual([{kunde_id:b.customer.id,vorgang_id:haupt.id}]);
 expect(await rechnungsereignisse(haupt.id)).toEqual([{von:full.actorId,davor:lieferantId,danach:b.customer.id}]);
 const paid=await withSession(full,()=>changeIncomingInvoiceStatusAction({invoiceId:haupt.id,version:haupt.version+1,clientKey:randomUUID(),
  result:'bezahlt',paidDate:'2026-11-27',proofFileId:dateien[0],duplicateId:null,reason:null,fields:null}));
 expect(paid).toMatchObject({code:'OK',invoice:{zahlstatus:'bezahlt'}});
 await expect(setze(c.customer.id,haupt.id)).rejects.toMatchObject({result:{code:'CONFLICT',message:eingangCopy.rechnungLieferantFest(haupt.nummer_intern,'bezahlt')}});
 if(!ohneLieferant.aufgabe_id)throw Error('TEST_I3_LIEFERANTENAUFGABE_FEHLT');
 await setze(c.customer.id,ohneLieferant.id);
 expect(await withSession(full,()=>getIntakeTaskAction({taskId:ohneLieferant.aufgabe_id!}))).toMatchObject({code:'OK',task:{
  status:'erledigt',erledigt_notiz:eingangCopy.rechnungLieferantGesetzt(c.customer.name)}});
 expect(await withSession(full,()=>getIncomingInvoiceAction({id:ohneLieferant.id}))).toMatchObject({code:'OK',view:{invoice:{
  lieferant_id:c.customer.id,zahlstatus:'unklar',unklar_grund:'Lieferant fehlt'}}});
 expect(await rechnungsereignisse(ohneLieferant.id)).toEqual([{von:full.actorId,davor:null,danach:c.customer.id}]);
});
