import {randomUUID} from 'node:crypto';
import {expect,it,vi} from 'vitest';
import {KREILE_TENANT_SLUG} from '@/lib/tenant';
import {sql,full,withSession} from './replayHarness';
import {customerFixture} from './orderFixture';
import {requestMailStep} from './requestMailStep';
import {installQuoteReplyProvider} from './quoteReplyProvider';
import {storeIntakeGoodsPhoto,storeOrderPhoto,storeItemPhoto} from './photoFixture';

// Extends the proven prefix through completion; invoice/payment/outgoing remain
// red until accepted quote prices survive conversion in the canonical writer.
it.each([{vat:1900,extra:false,outside:false,unpriced:false},{vat:700,extra:true,outside:false,unpriced:false},{vat:700,extra:true,outside:true,unpriced:false},{vat:700,extra:false,outside:true,unpriced:true}])('H1 T25 to payment: real PDF mail, reply, goods, completion and invoice boundary VAT $vat outside $outside unpriced $unpriced',async scenario=>{
 const itemId=await requestMailStep('H1');
 const customerId=await customerFixture('H1-KV');
 const {updateCustomerAction}=await import('@/app/actions/customers.actions');
 expect(await withSession(full,()=>updateCustomerAction({customerId,clientEventId:randomUUID(),paymentPreference:'vorkasse',handoverPreference:'shipping'}))).toMatchObject({code:'OK'});
 const {getIntakeCaptureAction,finishIntakeUseAction,setIntakeNoBusinessAction}=await import('@/app/actions/eingang.actions');
 const source=await withSession(full,()=>getIntakeCaptureAction(itemId));
 expect(source.code).toBe('OK');if(source.code!=='OK')throw Error('H1_SOURCE:'+source.code);
 for(const kind of ['info','erledigt'] as const){
  const key=randomUUID();
  expect(await withSession(full,()=>finishIntakeUseAction({items:[{itemId,version:source.capture.version}],clientEventId:key,kind,note:'TEST fachlicher KV fehlt noch'}))).toMatchObject({code:'VALIDATION_ERROR'});
  expect(await sql`SELECT version,einsatz,anliegen_offen FROM public.intake_item WHERE tenant_id=${KREILE_TENANT_SLUG} AND id=${itemId}::uuid`).toEqual([{version:source.capture.version,einsatz:'offen',anliegen_offen:['kv_anfrage']}]);
  expect(await sql`SELECT count(*)::integer AS n FROM public.intake_event WHERE tenant_id=${KREILE_TENANT_SLUG} AND item_id=${itemId}::uuid AND befehl_id=${key}::uuid`).toEqual([{n:0}]);
 }
 const noBusinessKey=randomUUID();
 expect(await withSession(full,()=>setIntakeNoBusinessAction({itemId,version:source.capture.version,clientEventId:noBusinessKey,reason:'info'}))).toMatchObject({code:'VALIDATION_ERROR'});
 expect(await sql`SELECT count(*)::integer AS n FROM public.intake_event WHERE tenant_id=${KREILE_TENANT_SLUG} AND item_id=${itemId}::uuid AND befehl_id=${noBusinessKey}::uuid`).toEqual([{n:0}]);
 await sql`UPDATE public.company_settings SET invoice_vat_rate_basis_points=${scenario.vat} WHERE tenant_id=${KREILE_TENANT_SLUG}`;
 const {createQuoteAction,readQuoteAction,readQuotePdfAction}=await import('@/app/actions/quotes.actions');
 // Synthetic H1 quote: shipment is included, so its unchanged amount assertions
 // continue to isolate accepted goods prices/extra work rather than S09's fee.
 const input={clientEventId:randomUUID(),customerId,dueDate:'2027-05-15',note:'TEST H1 KV aus echtem Original',positions:[{name:'TEST Trompete',quantity:4,material:'Messing',surfaceRequested:'verchromen',unit:'stueck',unitPriceCents:2500,lineTotalCents:10000}],shippingIncluded:true,source:{itemId,version:source.capture.version,message:true}};
 const created=await withSession(full,()=>createQuoteAction(input));
 expect(created.code).toBe('OK');if(created.code!=='OK')throw Error('H1_KV:'+created.code);
 expect(created.quote.lifecycle).toMatchObject({edition:1,sourceItemId:itemId,acceptedEdition:null});
 expect(await sql`SELECT kunde_id,vorgang_art,vorgang_id,anliegen_offen,einsatz FROM public.intake_item WHERE tenant_id=${KREILE_TENANT_SLUG} AND id=${itemId}::uuid`).toEqual([{kunde_id:customerId,vorgang_art:'kv',vorgang_id:created.quote.quoteId,anliegen_offen:[],einsatz:'erledigt'}]);
 expect(await sql`SELECT von::text,nachher->>'action' AS action FROM public.intake_event WHERE tenant_id=${KREILE_TENANT_SLUG} AND item_id=${itemId}::uuid AND befehl_id=${input.clientEventId}::uuid`).toEqual([{von:full.actorId,action:'kv.angelegt'}]);
 expect(await withSession(full,()=>readQuoteAction({quoteId:created.quote.quoteId}))).toMatchObject({code:'OK',quote:{version:1}});
 expect(await withSession(full,()=>readQuoteAction({quoteId:created.quote.quoteId,purpose:'operations'}))).toMatchObject({code:'OK',nextActionRule:{ruleId:'kv.entwurf',source:{id:created.quote.quoteId,version:1},hauptaktion:{elementId:'quote.send'}}});
 expect(await withSession(full,()=>getIntakeCaptureAction(itemId))).toMatchObject({code:'OK',capture:{usage:'erledigt',openConcerns:[]}});
 expect(await withSession(full,()=>createQuoteAction(structuredClone(input)))).toMatchObject({code:'OK',replayed:true,quote:{quoteId:created.quote.quoteId}});
 expect(await withSession(full,()=>createQuoteAction({...input,clientEventId:randomUUID()}))).toMatchObject({code:'CONFLICT'});
 expect(await sql`SELECT count(*)::integer AS n FROM private.quotes WHERE tenant_id=${KREILE_TENANT_SLUG} AND customer_id=${customerId}`).toEqual([{n:1}]);
 expect(await sql`SELECT count(*)::integer AS n FROM public.orders WHERE tenant_id=${KREILE_TENANT_SLUG} AND customer_id=${customerId}`).toEqual([{n:0}]);
 // Synthetic company fixture only; PDF itself uses the actual action, reads and renderer.
 await sql`INSERT INTO public.company_settings(id,tenant_id,company_name,street,zip,city,country,iban,bic,bank_name,tax_id,invoice_vat_rate_basis_points,invoice_payment_term_days)
 SELECT ${randomUUID()},${KREILE_TENANT_SLUG},'TEST Ablauf Galvanik','TEST Weg 1','70176','Stuttgart','Deutschland','DE02120300000000202051','BYLADEM1001','TEST Bank','DE123456789',1900,14
 WHERE NOT EXISTS(SELECT 1 FROM public.company_settings WHERE tenant_id=${KREILE_TENANT_SLUG})`;
 // requestMailStep may already have created this run's minimal sender fixture.
 if(!KREILE_TENANT_SLUG.startsWith('TEST-ablauf-'))throw Error('H1_TEST_COMPANY_ONLY');
 await sql`UPDATE public.company_settings SET street='TEST Weg 1',zip='70176',city='Stuttgart',country='Deutschland',iban='DE02120300000000202051',bic='BYLADEM1001',bank_name='TEST Bank',tax_id='DE123456789',invoice_vat_rate_basis_points=${scenario.vat},invoice_payment_term_days=14 WHERE tenant_id=${KREILE_TENANT_SLUG}`;
 const pdf=await withSession(full,()=>readQuotePdfAction({quoteId:created.quote.quoteId}));
 expect(pdf.code).toBe('OK');if(pdf.code!=='OK')throw Error('H1_PDF:'+pdf.code);
 expect(pdf.pdf.subarray(0,5).toString()).toBe('%PDF-');
 expect(pdf.document).toMatchObject({id:created.quote.quoteId,customerId,version:1,edition:1,linkedOrderId:null});
 expect(await withSession(full,()=>readQuoteAction({quoteId:created.quote.quoteId}))).toMatchObject({code:'OK',quote:{version:1,lifecycle:{sentEdition:null}}});
 const {sendCustomerMailAction}=await import('@/app/actions/communications.actions');
 const dispatch={targetType:'CUSTOMER' as const,targetId:customerId,clientRequestId:randomUUID(),subject:'TEST aktueller KV',body:'TEST hier ist die aktuelle Fassung.',attachment:{kind:'QUOTE' as const,documentId:created.quote.quoteId}};
 const sent=await withSession(full,()=>sendCustomerMailAction(dispatch));
 expect(sent,JSON.stringify(sent)).toMatchObject({code:'OK'});if(sent.code!=='OK')throw Error('H1_SEND:'+sent.code);
 expect(await sql`SELECT status,created_by FROM public.communication_threads WHERE tenant_id=${KREILE_TENANT_SLUG} AND id=${sent.data.threadId}::uuid`).toEqual([{status:'sent',created_by:full.actorId}]);
 expect(await sql`SELECT user_id::text,payload->'document'->>'id' AS quote_id,payload->'document'->>'edition' AS edition FROM public.events WHERE tenant_id=${KREILE_TENANT_SLUG} AND event_type='COMMUNICATION_DOCUMENT_SENT_V1' AND correlation_id=${dispatch.clientRequestId}::uuid`).toEqual([{user_id:full.actorId,quote_id:created.quote.quoteId,edition:'1'}]);
 expect(await withSession(full,()=>readQuoteAction({quoteId:created.quote.quoteId}))).toMatchObject({code:'OK',quote:{version:2,lifecycle:{sentEdition:1}}});
 expect(await withSession(full,()=>readQuoteAction({quoteId:created.quote.quoteId,purpose:'operations'}))).toMatchObject({code:'OK',nextActionRule:{ruleId:'kv.versendet',source:{id:created.quote.quoteId,version:2},hauptaktion:{elementId:'quote.accept'}}});
 expect(await withSession(full,()=>sendCustomerMailAction(structuredClone(dispatch)))).toMatchObject({code:'OK',data:{threadId:sent.data.threadId}});
 const sends=vi.mocked(globalThis.fetch).mock.calls.filter(([url,init])=>String(url).includes('graph.microsoft.com')&&init?.method==='POST');
 expect(sends).toHaveLength(1);
 const payload=JSON.parse(String(sends[0][1]?.body));
 expect(Buffer.from(payload.message.attachments[0].contentBytes,'base64').subarray(0,5).toString()).toBe('%PDF-');
 const graphId='TEST-H1-reply-'+randomUUID();
 installQuoteReplyProvider({graphId,internetId:'<'+graphId+'@example.invalid>',sentId:'TEST-H1-sent-'+randomUUID(),sentInternetId:'<TEST-H1-sent-'+randomUUID()+'@example.invalid>',sender:'TEST-'+customerId+'@example.invalid',pdfBase64:payload.message.attachments[0].contentBytes});
 const {importOutlookMailAction}=await import('@/app/actions/communications.actions');
 expect(await withSession(full,()=>importOutlookMailAction(graphId))).toMatchObject({code:'OK'});
 const {assignIntakeCustomerAction,selectIntakeConcernAction}=await import('@/app/actions/eingang.actions');
 const [reply]=await sql`SELECT id::text,version,kunde_id FROM public.intake_item WHERE tenant_id=${KREILE_TENANT_SLUG} AND graph_message_id=${graphId}`;
 if(reply.kunde_id===null)expect(await withSession(full,()=>assignIntakeCustomerAction({itemId:reply.id,version:reply.version,customerId,clientEventId:randomUUID(),mode:'manual'}))).toMatchObject({code:'OK'});
 const [assignedReply]=await sql`SELECT version FROM public.intake_item WHERE tenant_id=${KREILE_TENANT_SLUG} AND id=${reply.id}::uuid`;
 const selectedReply=await withSession(full,()=>selectIntakeConcernAction({itemId:reply.id,version:assignedReply.version,concern:'kv_annahme',clientEventId:randomUUID()}));
 expect(selectedReply.code).toBe('OK');if(selectedReply.code!=='OK')throw Error('H1_SELECT_REPLY:'+selectedReply.code);
 const {changeQuoteLifecycleAction}=await import('@/app/actions/quotes.actions');
 const acceptance={quoteId:created.quote.quoteId,expectedVersion:2,edition:1,action:'accept' as const,evidence:'TEST Zusage aus tatsächlichem Antwortoriginal',clientEventId:randomUUID(),source:{itemId:reply.id,version:selectedReply.capture.version,message:true}};
 const accepted=await withSession(full,()=>changeQuoteLifecycleAction(acceptance));
 expect(accepted,JSON.stringify(accepted)).toMatchObject({code:'OK',quote:{version:3,lifecycle:{acceptedEdition:1}}});
 expect(await sql`SELECT zugesagt_fassung,linked_order_id FROM private.quotes WHERE tenant_id=${KREILE_TENANT_SLUG} AND id=${created.quote.quoteId}::uuid`).toEqual([{zugesagt_fassung:1,linked_order_id:null}]);
 expect(await withSession(full,()=>readQuoteAction({quoteId:created.quote.quoteId}))).toMatchObject({code:'OK',quote:{version:3,lifecycle:{acceptedEdition:1}}});
 expect(await withSession(full,()=>readQuoteAction({quoteId:created.quote.quoteId,purpose:'operations'}))).toMatchObject({code:'OK',nextActionRule:{ruleId:'kv.zugesagt',source:{id:created.quote.quoteId,version:3},hauptaktion:{elementId:'quote.receive'}}});
 expect(await withSession(full,()=>changeQuoteLifecycleAction(structuredClone(acceptance)))).toMatchObject({code:'OK',replayed:true});
 expect(await sql`SELECT user_id::text,payload->'replyProof'->>'sourceItemId' AS source_id FROM public.events WHERE tenant_id=${KREILE_TENANT_SLUG} AND client_event_id=${acceptance.clientEventId}::uuid`).toEqual([{user_id:full.actorId,source_id:reply.id}]);
 expect(await sql`SELECT count(*)::integer AS n FROM public.orders WHERE tenant_id=${KREILE_TENANT_SLUG} AND customer_id=${customerId}`).toEqual([{n:0}]);
 const label=await storeIntakeGoodsPhoto(),content=await storeIntakeGoodsPhoto(label.itemId);
 const goodsCapture=await withSession(full,()=>getIntakeCaptureAction(label.itemId));
 expect(goodsCapture.code).toBe('OK');if(goodsCapture.code!=='OK')throw Error('H1_GOODS_CAPTURE:'+goodsCapture.code);
 const goodsId=randomUUID(),conversionKey=randomUUID();
 const acceptedView=await withSession(full,()=>readQuoteAction({quoteId:created.quote.quoteId}));
 expect(acceptedView.code).toBe('OK');if(acceptedView.code!=='OK')throw Error('H1_CURRENT_POSITIONS:'+acceptedView.code);
 const goods={id:goodsId,clientKey:randomUUID(),clientEventId:randomUUID(),itemId:label.itemId,quoteId:created.quote.quoteId,expectedQuoteVersion:3,sourceVersion:goodsCapture.capture.version,expectedVersion:0,mode:'erfassung' as const,command:'accept' as const,card:1 as const,packagesReceived:1,packagesTotal:1,condition:'unauffaellig' as const,deviations:[],foundUnattended:false,foundAt:null,procedure:'stimmt' as const,procedureNote:null,photos:[{fileId:label.fileId,kind:'uebersicht' as const},{fileId:content.fileId,kind:'teile' as const}],location:'TEST Regal H1',quantities:acceptedView.quote.positions.map(row=>({itemId:row.id,expected:row.quantity,received:null,confirmed:true,note:null}))};
 const conversion={quoteId:created.quote.quoteId,clientEventId:conversionKey,expectedVersion:3,confirmedAward:true as const,confirmedOrderDueDate:'2027-05-15',handoverMode:'shipping' as const,paymentMode:'vorkasse' as const,goodsReceiptId:goodsId};
 const {convertQuoteToOrderAction}=await import('@/app/actions/quotes.actions');
 const converted=await withSession(full,()=>convertQuoteToOrderAction(conversion,goods));
 expect(converted,JSON.stringify(converted)).toMatchObject({code:'OK'});if(converted.code!=='OK')throw Error('H1_GOODS_ORDER:'+converted.code);
 expect(await sql`SELECT station,handover_mode,payment_mode FROM public.orders WHERE tenant_id=${KREILE_TENANT_SLUG} AND id=${converted.orderReceipt.orderId}`).toEqual([{station:'angenommen',handover_mode:'shipping',payment_mode:'vorkasse'}]);
 const {getLiveOrderCardAction}=await import('@/app/actions/orders.actions');
 expect(await withSession(full,()=>getLiveOrderCardAction({orderId:converted.orderReceipt.orderId}))).toMatchObject({code:'OK',data:{card:{id:converted.orderReceipt.orderId}}});
 expect(await withSession(full,()=>convertQuoteToOrderAction(structuredClone(conversion),structuredClone(goods)))).toMatchObject({code:'OK',orderReceipt:{orderId:converted.orderReceipt.orderId}});
 expect(await sql`SELECT count(*)::integer AS n FROM public.orders WHERE tenant_id=${KREILE_TENANT_SLUG} AND customer_id=${customerId}`).toEqual([{n:1}]);
 expect(await sql`SELECT auftrag_id,kv_id,lagerort FROM public.goods_receipt WHERE tenant_id=${KREILE_TENANT_SLUG} AND id=${goodsId}::uuid`).toEqual([{auftrag_id:converted.orderReceipt.orderId,kv_id:created.quote.quoteId,lagerort:'TEST Regal H1'}]);
 expect(await sql`SELECT quantity::integer FROM public.items WHERE tenant_id=${KREILE_TENANT_SLUG} AND order_id=${converted.orderReceipt.orderId}`).toEqual([{quantity:4}]);
 expect(await sql`SELECT user_id::text FROM public.events WHERE tenant_id=${KREILE_TENANT_SLUG} AND order_id=${converted.orderReceipt.orderId} AND event_type='ORDER_INTAKE_CREATED_V1'`).toEqual([{user_id:full.actorId}]);
 expect(await withSession(full,()=>readQuoteAction({quoteId:created.quote.quoteId}))).toMatchObject({code:'OK',quote:{linkedOrderId:converted.orderReceipt.orderId}});
 const {transitionWareneingangToGalvanikAction}=await import('@/app/actions/orders.actions');
 const initialCard=await withSession(full,()=>getLiveOrderCardAction({orderId:converted.orderReceipt.orderId}));
 expect(initialCard.code).toBe('OK');if(initialCard.code!=='OK')throw Error('H1_WAITING_CARD:'+initialCard.code);
 const handoff={orderId:converted.orderReceipt.orderId,expectedVersion:initialCard.data.card.version,clientEventId:randomUUID()};
 const moved=await withSession(full,()=>transitionWareneingangToGalvanikAction(handoff));
 expect(moved,JSON.stringify(moved)).toMatchObject({code:'OK'});
 expect(await sql`SELECT station FROM public.orders WHERE tenant_id=${KREILE_TENANT_SLUG} AND id=${converted.orderReceipt.orderId}`).toEqual([{station:'galvanik'}]);
 expect(await withSession(full,()=>getLiveOrderCardAction({orderId:converted.orderReceipt.orderId}))).toMatchObject({code:'OK',data:{card:{station:'galvanik'}}});
 expect(await withSession(full,()=>transitionWareneingangToGalvanikAction(structuredClone(handoff)))).toMatchObject({code:'OK',replayed:true});
 if(moved.code!=='OK')throw Error('H1_HANDOFF:'+moved.code);
 const orderId=converted.orderReceipt.orderId;
 if(scenario.extra)await sql`UPDATE public.company_settings SET invoice_vat_rate_basis_points=1900 WHERE tenant_id=${KREILE_TENANT_SLUG}`;
 const {setOrderItemFinishedAction,getExtraWorkMasterDataAction,setExtraWorkHourlyRateAction,freezeOrderAction}=await import('@/app/actions/orders.actions');
 let orderVersion=moved.receipt.aggregateVersion;
 let outsideItemId:string|undefined;
 if(scenario.outside){
  const current=await withSession(full,()=>getLiveOrderCardAction({orderId}));
  expect(current).toMatchObject({code:'OK'});if(current.code!=='OK')throw Error('TEST_S07_OUTSIDE_CARD');
  outsideItemId=randomUUID();
  const {changeOrderContentAction}=await import('@/app/actions/orders.actions');
  const changed=await withSession(full,()=>changeOrderContentAction({orderId,expectedVersion:orderVersion,clientEventId:randomUUID(),note:current.data.card.note,items:[...current.data.card.items.map(item=>({id:item.id,catalogServiceId:item.catalogServiceId,name:item.name,quantity:item.quantity,material:item.material,surface:item.surfaceRequested,unit:item.unit,unitPriceCents:item.unitPriceCents,vatRateBasisPoints:item.vatRateBasisPoints})),{id:outsideItemId!,catalogServiceId:null,name:'TEST S07 additional part outside quote',quantity:2,material:'Messing',surface:'Verchromen',unit:'Stück',unitPriceCents:scenario.unpriced?null:1500,vatRateBasisPoints:null}]}));
  expect(changed).toMatchObject({code:'OK'});if(changed.code!=='OK')throw Error('TEST_S07_OUTSIDE_CONTENT:'+changed.code);
  orderVersion=changed.receipt.aggregateVersion;
 }
 const actualParts=await sql`SELECT id FROM public.items WHERE tenant_id=${KREILE_TENANT_SLUG} AND order_id=${orderId} ORDER BY id`;
 const master=await withSession(full,()=>getExtraWorkMasterDataAction());
 expect(master.code).toBe('OK');if(master.code!=='OK')throw Error('H1_MASTER:'+master.code);
 if(!master.data.currentRate)expect(await withSession(full,()=>setExtraWorkHourlyRateAction({rateId:randomUUID(),expectedVersion:0,hourlyRateCents:14000,clientEventId:randomUUID()}))).toMatchObject({code:'OK'});
 let extraApprovalEventId:string|undefined;
 if(scenario.extra){
  const {configureExtraWorkCatalogPositionAction,changeOrderItemExtraWorkAction,recordPhoneExtraWorkApprovalAction}=await import('@/app/actions/orders.actions');
  const positionId=randomUUID();
  expect(await withSession(full,()=>configureExtraWorkCatalogPositionAction({positionId,expectedVersion:0,name:scenario.outside?'TEST A4 Zusatz am eigenen Teil':'TEST A4 KV Zusatz',standardMinutes:60,active:true,clientEventId:randomUUID()}))).toMatchObject({code:'OK'});
  const lineId=randomUUID();
  const extra=await withSession(full,()=>changeOrderItemExtraWorkAction({lineId,orderId,itemId:outsideItemId??actualParts[0].id,catalogPositionId:positionId,minutes:60,active:true,expectedLineVersion:0,expectedOrderVersion:orderVersion,clientEventId:randomUUID()}));
  expect(extra).toMatchObject({code:'OK'});if(extra.code!=='OK')throw Error('TEST_A4_KV_EXTRA:'+extra.code);orderVersion=extra.receipt.aggregateVersion;
  // The fixture bills the full €140 only once the customer has approved the booked work.
  const [workshopFlag]=await sql<{enabled:boolean}[]>`SELECT enabled FROM public.feature_flags WHERE id='p3_werkstatt'`;
  expect(workshopFlag).toBeDefined();
  try{
   await sql`UPDATE public.feature_flags SET enabled=true WHERE id='p3_werkstatt'`;
   const approval=await withSession(full,()=>recordPhoneExtraWorkApprovalAction({
    orderId,clientEventId:randomUUID(),positions:[{lineId,lineVersion:extra.receipt.lineVersion}],
    approvedNetAmountCents:14000,confirmationText:'TEST: Ich bestätige 140 Euro netto für die Mehrarbeit.',
   }));
   if(approval.code!=='OK')throw Error('H1_EXTRA_WORK_APPROVAL:'+approval.code);
   extraApprovalEventId=approval.eventId;
  }finally{
   await sql`UPDATE public.feature_flags SET enabled=${workshopFlag.enabled} WHERE id='p3_werkstatt'`;
  }
 }
 let outsideFinish:Parameters<typeof setOrderItemFinishedAction>[0]|undefined;
 for(const part of actualParts){
  const finishInput={orderId,itemId:part.id,expectedVersion:orderVersion,clientEventId:randomUUID(),finished:true};
  if(part.id===outsideItemId)outsideFinish=finishInput;
  const finished=await withSession(full,()=>setOrderItemFinishedAction(finishInput));
  expect(finished,JSON.stringify(finished)).toMatchObject({code:'OK'});
  if(finished.code!=='OK')throw Error('H1_FINISH:'+finished.code);
  orderVersion=finished.receipt.aggregateVersion;
 }
 const snapshots=await sql`SELECT item_id,quantity::text,net_cents::int,price_source->>'kind' AS kind,price_source->>'quoteId' AS quote_id FROM private.order_production_snapshots WHERE tenant_id=${KREILE_TENANT_SLUG} AND order_id=${orderId} AND component='base' AND direction=1`;
 expect(snapshots.filter(row=>row.kind==='quote').map(({item_id:_,...row})=>{void _;return row;})).toEqual([{quantity:'4.000',net_cents:10000,kind:'quote',quote_id:created.quote.quoteId}]);
 expect(snapshots).toHaveLength(scenario.outside?2:1);
 if(scenario.outside)expect(snapshots.find(row=>row.item_id===outsideItemId)).toMatchObject({quantity:'2.000',net_cents:scenario.unpriced?null:3000,kind:'item',quote_id:null});
 if(scenario.unpriced){
  expect(await withSession(full,()=>getLiveOrderCardAction({orderId}))).toMatchObject({code:'OK',data:{card:{operationalFacts:{pricesMissing:true},items:expect.arrayContaining([expect.objectContaining({id:outsideItemId,finished:true,unitPriceCents:null})])}}});
  if(!outsideFinish)throw Error('TEST_S07_UNPRICED_FINISH_MISSING');
  expect(await withSession(full,()=>setOrderItemFinishedAction(JSON.parse(JSON.stringify(outsideFinish))))).toMatchObject({code:'OK',replayed:true});
  const tasks=await sql`SELECT id,fuer_bereich,status FROM public.tasks WHERE tenant_id=${KREILE_TENANT_SLUG} AND bezug_typ='auftrag' AND bezug_id=${orderId}`;
  // PL13.11.20:20 corrected A07-13: absence of a price is not a technical retry.
  expect(tasks).toHaveLength(0);
 }
 await storeOrderPhoto(orderId);
 for(const item of actualParts)await storeItemPhoto(orderId,item.id);
 const freeze={orderId,freezeId:randomUUID(),expectedVersion:orderVersion,clientEventId:randomUUID()};
 const frozen=await withSession(full,()=>freezeOrderAction(freeze));
 expect(frozen,JSON.stringify(frozen)).toMatchObject({code:'OK'});if(frozen.code!=='OK')throw Error('H1_FREEZE:'+frozen.code);
 expect(await withSession(full,()=>getLiveOrderCardAction({orderId}))).toMatchObject({code:'OK',data:{card:{station:'fertig'}}});
 expect(await withSession(full,()=>freezeOrderAction(structuredClone(freeze)))).toMatchObject({code:'OK',replayed:true});
 const {issueInvoiceAction,getInvoiceReceiptAction,setInvoiceItemPricesAction}=await import('@/app/actions/invoices.actions');
 let invoiceVersion=frozen.receipt.aggregateVersion;
 if(scenario.unpriced){
  expect(await withSession(full,()=>issueInvoiceAction({orderId,expectedVersion:invoiceVersion,clientEventId:randomUUID()}))).toMatchObject({code:'VALIDATION_ERROR'});
  expect(await sql`SELECT count(*)::integer AS n FROM public.invoices WHERE tenant_id=${KREILE_TENANT_SLUG} AND order_id=${orderId}`).toEqual([{n:0}]);
  const priceInput={orderId,expectedVersion:invoiceVersion,clientEventId:randomUUID(),prices:[{itemId:outsideItemId!,unitPriceCents:1500}]};
  const priced=await withSession(full,()=>setInvoiceItemPricesAction(priceInput));
  expect(priced,JSON.stringify(priced)).toMatchObject({code:'OK'});if(priced.code!=='OK')throw Error('TEST_S07_MISSING_PRICE_WRITE');
  expect(await withSession(full,()=>setInvoiceItemPricesAction(JSON.parse(JSON.stringify(priceInput))))).toMatchObject({code:'OK',replayed:true});
  invoiceVersion=priced.receipt.aggregateVersion;
  expect(await withSession(full,()=>getLiveOrderCardAction({orderId}))).toMatchObject({code:'OK',data:{card:{version:invoiceVersion,items:expect.arrayContaining([expect.objectContaining({id:outsideItemId,finished:true,unitPriceCents:1500})])}}});
  expect(await sql`SELECT net_cents::integer AS net_cents,component FROM private.order_production_snapshots WHERE tenant_id=${KREILE_TENANT_SLUG} AND order_id=${orderId} AND item_id=${outsideItemId!} ORDER BY component`).toEqual([{net_cents:null,component:'base'},{net_cents:3000,component:'pricing'}]);
 }
 const issue={orderId,expectedVersion:invoiceVersion,clientEventId:randomUUID()};
 const issued=await withSession(full,()=>issueInvoiceAction(issue));
 const invoiceSource=issued.code==='OK'?null:await sql.begin(async tx=>{await tx`SELECT set_config('app.tenant_id',${KREILE_TENANT_SLUG},true)`;return tx`SELECT seller_config_complete,customer_config_complete,base_prices_complete,effective_integrity_ok,invoice_payment_term_days,invoice_vat_rate_basis_points FROM private.v_invoice_issue_source_v2 WHERE tenant_id=${KREILE_TENANT_SLUG} AND order_id=${orderId}`;});
 expect(issued,JSON.stringify({issued,invoiceSource})).toMatchObject({code:'OK'});if(issued.code!=='OK')throw Error('H1_INVOICE:'+issued.code);
 if(scenario.unpriced)expect(issued.receipt).toMatchObject({netAmountCents:13000,vatAmountCents:910,grossAmountCents:13910});
 if(scenario.extra){
  const [freezeTotal]=await sql`SELECT sum(net_cents)::integer AS net_cents FROM private.order_production_snapshots WHERE tenant_id=${KREILE_TENANT_SLUG} AND order_id=${orderId} AND direction=1`;
  expect(issued.receipt.netAmountCents).toBe(freezeTotal.net_cents);
  expect(issued.receipt).toMatchObject(scenario.outside?{netAmountCents:27000,vatAmountCents:3930,grossAmountCents:30930}:{netAmountCents:24000,vatAmountCents:1680,grossAmountCents:25680});
  const [original]=await sql`SELECT snapshot FROM public.invoices WHERE tenant_id=${KREILE_TENANT_SLUG} AND id=${issued.receipt.invoiceId}::uuid`;
  expect(original.snapshot.lines.map((line:{vat_rate_basis_points:number})=>line.vat_rate_basis_points)).toEqual(scenario.outside?[700,1900,1900]:[700,700]);
  expect(original.snapshot.lines).toContainEqual(expect.objectContaining({
   type:'EXTRA_WORK',minutes:60,amountCents:14000,approvalEventIds:[extraApprovalEventId],
  }));
 }
 expect(await withSession(full,()=>getInvoiceReceiptAction({orderId,clientEventId:issue.clientEventId}))).toMatchObject({code:'OK'});
 expect(await withSession(full,()=>issueInvoiceAction(structuredClone(issue)))).toMatchObject({code:'OK',replayed:true});
 const {getOrderPaymentStateAction,confirmPaymentAction}=await import('@/app/actions/payments.actions');
 const beforePay=await withSession(full,()=>getOrderPaymentStateAction({orderId}));
 expect(beforePay).toMatchObject({code:'OK',data:{mode:'vorkasse',goodsOutAllowed:false,payment:{status:'offen'}}});
 if(beforePay.code!=='OK'||!beforePay.data.payment)throw Error('H1_PAYMENT_READ');
 const payment={invoiceId:issued.receipt.invoiceId,amount:beforePay.data.payment.openAmountCents,method:'ueberweisung' as const,expectedVersion:beforePay.data.payment.paymentVersion,clientEventId:randomUUID()};
 const paid=await withSession(full,()=>confirmPaymentAction(payment));
 expect(paid,JSON.stringify(paid)).toMatchObject({code:'OK',receipt:{confirmedBy:full.actorId,openAmountCents:0}});
 expect(await withSession(full,()=>getOrderPaymentStateAction({orderId}))).toMatchObject({code:'OK',data:{goodsOutAllowed:true,payment:{status:'bezahlt',openAmountCents:0}}});
 expect(await withSession(full,()=>confirmPaymentAction(structuredClone(payment)))).toMatchObject({code:'OK',replayed:true});
 expect(await sql`SELECT user_id::text FROM public.events WHERE tenant_id=${KREILE_TENANT_SLUG} AND client_event_id=${payment.clientEventId}::uuid AND event_type='PAYMENT_CONFIRMED_V1'`).toEqual([{user_id:full.actorId}]);
});
