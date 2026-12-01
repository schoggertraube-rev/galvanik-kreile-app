'use client';
import {usePermissions} from '@/lib/auth/PermissionsContext';
import {captureDeviceReadFence,readDevicePortResponse,retainDevicePortResponse} from '@/lib/offline/devicePortRead';
import {deviceQuoteCardData} from '@/lib/offline/refreshDeviceQuotes';
import {readCacheScopeMarker} from '@/lib/offline/cacheScopeMarker';
import {readDeviceFirst} from '@/lib/offline/serverReachability';
import {parseQuoteOverlayTarget,quoteOverlayTarget} from '@/lib/domain/quoteOverlayTarget';
import {useOverlayStore} from '@/lib/overlayStore';
import {CommunicationPanel} from '@/components/communication/CommunicationPanel';
import {sendCustomerMailAction} from '@/app/actions/communications.actions';
import {useMemo} from 'react';
import {getGoodsReceiptsAction,recordQuoteGoodsReturnAction,getQuoteGoodsReturnsAction,saveGoodsReceiptAction} from '@/app/actions/eingang.actions';
import {transitionWareneingangToGalvanikAction} from '@/app/actions/orders.actions';
import {QuoteReplyPicker,type QuoteReplyPickerPorts,QuoteCard,type QuoteCardPorts} from '@/modules/quotes/public';
import {undoQuoteConversionAction,readQuoteReplyTargetsAction,prepareQuoteCopyAction,duplicateQuoteAction,readQuoteAction,convertQuoteToOrderAction,changeQuoteLifecycleAction,prepareQuoteTextChangeAction,updateQuoteAction} from '@/app/actions/quotes.actions';

function QuoteMailView({draft,customerId}:{draft:import('@/modules/quotes/public').QuoteMailDraft;customerId:string}){return <CommunicationPanel targetType="CUSTOMER" targetId={customerId} composer={draft}/>;}

export function QuoteCardAppAdapter({quoteId,onClose,onOpenCustomer,onOpenOrder}:{quoteId:string;onClose:()=>void;onOpenCustomer:(id:string)=>void;onOpenOrder:(id:string)=>void}){
 const {offlineScope,offline24h,status,hasArea,canAction}=usePermissions();
 const authenticated=status==='authenticated';
 const canReadPrices=hasArea('preise')&&hasArea('auftraege');
 const canEdit=canReadPrices&&canAction('createQuote');
 const canReceive=hasArea('eingang');
 const {id,sourceId,initialIntent}=parseQuoteOverlayTarget(quoteId);
 const pickerPorts=useMemo<QuoteReplyPickerPorts>(()=>({read:()=>readQuoteReplyTargetsAction({sourceItemId:sourceId??''})}),[sourceId]);
 const ports=useMemo<QuoteCardPorts>(()=>({clarify:saveGoodsReceiptAction,returnGoods:recordQuoteGoodsReturnAction,undo:undoQuoteConversionAction,copySource:prepareQuoteCopyAction,duplicate:duplicateQuoteAction,send:async input=>{const result=await sendCustomerMailAction({targetType:'CUSTOMER',targetId:input.customerId,clientRequestId:input.clientRequestId,subject:input.subject,body:input.body,confirmedResend:input.confirmedResend,attachment:{kind:'QUOTE',documentId:input.quoteId}});return result.code==='OK'?{code:'OK' as const}:{code:'ERROR' as const,message:result.message,unclear:result.code==='UNAVAILABLE'||result.code==='CONFLICT',...('resend'in result&&result.resend?{resend:result.resend}:{}),...('newPrepare'in result&&result.newPrepare?{newPrepare:result.newPrepare}:{})};},read:async (id,showDevice)=>{
  type CardRead=Awaited<ReturnType<QuoteCardPorts['read']>>;
  const online=async():Promise<CardRead>=>{
   const readFence=offlineScope?await captureDeviceReadFence(offlineScope,offline24h):null;
   const result=await readQuoteAction({quoteId:id,purpose:'operations'});
   if(result.code!=='OK')return result;
   if(offline24h&&offlineScope&&result.cacheLoginScope)await retainDevicePortResponse(offlineScope,true,{port:'quote.u2',portVersion:1,objectId:id,serverReadAt:result.serverReadAt,sourceLoginScope:result.cacheLoginScope,response:result.nextActionRule,data:deviceQuoteCardData(result)},readFence);
   let reply;
   if(sourceId){const source=await readQuoteReplyTargetsAction({sourceItemId:sourceId,quoteId:id});if(source.code!=='OK')return source;reply={source:{itemId:source.source.id,version:source.source.version,message:source.source.channel==='mail'},text:source.source.text,files:source.source.files,concerns:source.source.openConcerns};}
   if(!result.quote.linkedOrderId){const returns=await getQuoteGoodsReturnsAction(id);if(returns.code!=='OK')return returns;return {...result,reply,goodsReturns:returns.receipts};}
   const goods=await getGoodsReceiptsAction(result.quote.linkedOrderId);if(goods.code!=='OK')return {...result,reply,progress:null,progressError:goods.message};return {...result,reply,progress:{orderId:goods.order.id,number:goods.order.number??result.quote.linkedOrderId,version:goods.order.version,station:goods.order.station,status:goods.order.status,ware:goods.order.ware,canStart:goods.canStartGalvanik,receipts:goods.receipts.map(row=>({status:row.status,location:row.lagerort??null,open:row.offen}))}};
  };
  const device=async():Promise<CardRead|null>=>{
   if(!offlineScope)return null;
   const saved=await readDevicePortResponse(offlineScope,offline24h,{port:'quote.u2',objectId:id});
   if(saved.code!=='OK'||saved.value.port!=='quote.u2'||saved.value.sourceLoginScope!==readCacheScopeMarker())return null;
   const data=saved.value.data;
   if(!data||data.quote.quoteId!==id)return null;
   const {quote,undo}=data;
   if(!canReadPrices&&(quote.totalNetCents!==null||quote.lifecycle?.calculation!=null||
     quote.positions.some(row=>row.unitPriceCents!==null||row.lineTotalCents!==null||row.vatRateBasisPoints!=null)))return null;
   return {code:'OK',quote,undo,canEdit,canOperate:true,canReceive,source:'device'};
  };
  const {value}=await readDeviceFirst<CardRead|null>(online,device,Boolean(authenticated&&offline24h&&offlineScope),result=>{
   if(result?.code==='OK'&&result.source==='device')showDevice?.(result);
  });
  if(!value)throw new Error('OFFLINE_QUOTE_U2_SOURCE_INCOMPLETE');
  return value;
 },startGalvanik:transitionWareneingangToGalvanikAction,change:changeQuoteLifecycleAction,convert:(input,telephone)=>convertQuoteToOrderAction(input,undefined,telephone),prepare:prepareQuoteTextChangeAction,update:updateQuoteAction}),[sourceId,offlineScope,offline24h,authenticated,canReadPrices,canEdit,canReceive]);
 if(!id&&sourceId)return <QuoteReplyPicker ports={pickerPorts} onClose={onClose} onQuote={target=>{onClose();useOverlayStore.getState().openQuote(quoteOverlayTarget(target,sourceId));}} onAssign={()=>{onClose();window.dispatchEvent(new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel:'mailein',arg:sourceId}}));}}/>;
 return <QuoteCard key={JSON.stringify([id,offlineScope,authenticated,offline24h,canReadPrices])} quoteId={id} initialIntent={initialIntent} ports={ports} onClose={onClose} onQuote={id=>{onClose();useOverlayStore.getState().openQuote(id);}} MailView={QuoteMailView} onCustomer={onOpenCustomer} onOrder={onOpenOrder} onOriginal={(item,file)=>window.dispatchEvent(new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel:'original',arg:item+'#'+file}}))} onGoods={id=>window.dispatchEvent(new CustomEvent("kreile:oeffne",{cancelable:true,detail:{ziel:"kvware",arg:id+(sourceId?"#"+sourceId:"")}}))}/>;
}
