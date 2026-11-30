"use client";
import {captureDeviceReadFence,readDevicePortResponse,retainDevicePortResponse} from '@/lib/offline/devicePortRead';
import {readDeviceFirst,readServerReachability,subscribeServerReachability} from '@/lib/offline/serverReachability';
import {useCallback,useEffect,useState} from "react";
import {useRouter} from "next/navigation";
import {
  getCustomerSummaryAction,
  readCustomerAddressAction,
  revokeCustomerAgreementAction,
  saveCustomerAgreementAction,
  updateCustomerAction,
} from "@/app/actions/customers.actions";
import {CustomerCardView,type CustomerCardModel,type CustomerCardState,type UpdateCustomerInput} from "@/modules/customers/public";
import {useOverlayStore} from "@/lib/overlayStore";
import {usePermissions} from "@/lib/auth/PermissionsContext";
import {requestGlobalCreate} from "@/components/layout/GlobalCreateFlow";
import {DomainAttachmentPanel} from "@/components/attachments/DomainAttachmentPanel";
import {CommunicationPanel} from "@/components/communication/CommunicationPanel";
import {ComplaintPanel} from '@/modules/customers/public';
import {getComplaints} from '@/app/actions/complaints.actions';
import {readCacheScopeMarker} from '@/lib/offline/cacheScopeMarker';

type CustomerRead=Awaited<ReturnType<typeof getCustomerSummaryAction>>;
type Summary=Omit<Extract<CustomerRead,{code:"OK"}>["data"],"nextActionRule">;
type CachedCustomerRead={code:"OK";data:Summary;serverReadAt:string;cacheLoginScope:string};
function toCard(c:Summary):CustomerCardModel {
  return {...c,type:c.customerType,contactPerson:c.contactPerson,address:c.street,notes:c.notes};
}
const customerCardRequestFailed="Kundenkarte konnte nicht sicher geladen werden. Code: CUSTOMER_CARD_REQUEST_FAILED.";

export function CustomerCardAppAdapter({customerId,takeover,onOpenOrder,onClose,fallbackHref}:{customerId:string;takeover?:unknown;onOpenOrder?:(id:string)=>void;onClose?:()=>void;fallbackHref?:"/customers"}) {
  const router=useRouter();
  const storeOrder=useOverlayStore(state=>state.openOrder);
  const storeClose=useOverlayStore(state=>state.pop);
  const {hasArea,offlineScope,offline24h}=usePermissions();
  const [resolvedId,mode]=customerId.split("#");
  const canReadCustomer=hasArea("kunden");
  const canReadMoney=hasArea("zahlungen");
  const canReadPrices=hasArea("preise");
  const canUseDevice=useCallback((data:Summary)=>canReadCustomer
    && (canReadMoney||data.invoiceRevenueCents===undefined&&data.invoiceOpenCents===undefined)
    && (canReadPrices||data.invoiceUnsentCount===undefined),[canReadCustomer,canReadMoney,canReadPrices]);
  const [loaded,setLoaded]=useState<CustomerCardState & {standVom?:string;cached?:CachedCustomerRead}>({kind:"loading"});
  const state:typeof loaded=loaded.kind==="data"&&(
    loaded.card.id!==resolvedId||loaded.cached&&(
      !offline24h||loaded.cached.cacheLoginScope!==readCacheScopeMarker()||!canUseDevice(loaded.cached.data)
    )
  )?{kind:"loading"}:loaded;
  const load=useCallback(async(preserveCard=false,allowDevice=false,active:()=>boolean=()=>true,onServerResponse?:()=>void):Promise<CustomerCardModel|null>=>{
    const readFence=offlineScope?captureDeviceReadFence(offlineScope,offline24h):Promise.resolve(null);
    const online=async()=>{
      await readFence;
      return getCustomerSummaryAction({customerId:resolvedId});
    };
    const device=async():Promise<CachedCustomerRead|null>=>{
      if(!offlineScope)return null;
      const found=await readDevicePortResponse(offlineScope,offline24h,{port:'customer.u2',objectId:resolvedId});
      if(found.code!=='OK'||found.value.port!=='customer.u2'||!found.value.data||!canUseDevice(found.value.data))return null;
      const {data,serverReadAt,sourceLoginScope}=found.value;
      return {code:"OK",data,serverReadAt,cacheLoginScope:sourceLoginScope};
    };
    const showDevice=(saved:CustomerRead|CachedCustomerRead|null)=>{
      if(saved?.code!=="OK"||!saved.cacheLoginScope||!active())return;
      const {data,serverReadAt,cacheLoginScope}=saved;
      setLoaded({kind:"data",card:toCard(data),standVom:serverReadAt,cached:{code:"OK",data,serverReadAt,cacheLoginScope}});
    };
    const {value:result,source}=await readDeviceFirst<CustomerRead|CachedCustomerRead|null>(
      online,device,allowDevice&&Boolean(offline24h&&offlineScope),showDevice,
    );
    if(!active())return null;
    if(!result){
      setLoaded({kind:"error",message:customerCardRequestFailed});
      return null;
    }
    if(source==='device'){
      showDevice(result);
      return result.code==="OK"?toCard(result.data):null;
    }
    onServerResponse?.();
    if(result.code!=="OK"){
      const kind=result.code==="FORBIDDEN"||result.code==="UNAUTHENTICATED"?"denied":result.code==="NOT_FOUND"?"not-found":result.code==="VALIDATION_ERROR"?"conflict":"error";
      if(!preserveCard)setLoaded({kind,message:result.message});
      return null;
    }
    const card=toCard(result.data);
    setLoaded({kind:"data",card});
    if(offline24h&&offlineScope&&"nextActionRule" in result.data){
      const {nextActionRule,...data}=result.data;
      if(nextActionRule&&result.cacheLoginScope)await retainDevicePortResponse(offlineScope,true,{
        port:'customer.u2',portVersion:1,objectId:resolvedId,serverReadAt:result.serverReadAt,
        sourceLoginScope:result.cacheLoginScope,response:nextActionRule,data,
      },await readFence);
      else console.error('[OFFLINE_CUSTOMER_U2_SOURCE_INCOMPLETE]');
    }
    return card;
  },[resolvedId,offlineScope,offline24h,canUseDevice]);
  useEffect(()=>{
    let active=true;
    let reachable=readServerReachability();
    let waitingForServer=true;
    let revision=0;
    const refresh=()=>{
      const current=++revision;
      const isCurrent=()=>active&&current===revision;
      void load(false,true,isCurrent,()=>{waitingForServer=false;}).catch(error=>{
        if(!isCurrent())return;
        console.error("[CUSTOMER_CARD_REQUEST_FAILED]",{errorName:error instanceof Error?error.name:"UnknownError"});
        setLoaded({kind:"error",message:customerCardRequestFailed});
      });
    };
    const unsubscribe=subscribeServerReachability(()=>{
      const wasReachable=reachable;
      reachable=readServerReachability();
      if(!wasReachable&&reachable&&waitingForServer)refresh();
    });
    const timer=window.setTimeout(()=>{if(revision===0)refresh();},0);
    return()=>{active=false;unsubscribe();window.clearTimeout(timer);};
  },[load]);
  const save=async(input:UpdateCustomerInput)=>{
    const result=await updateCustomerAction(input);
    if(result.code!=="OK"){
      if(result.code==="CONFLICT"&&"fields" in result&&result.fields){
        const current=await load(true);
        if(current)return {ok:false as const,message:result.message,conflict:{fields:result.fields,current}};
        return {ok:false as const,message:customerCardRequestFailed};
      }
      return {ok:false as const,code:result.code,message:result.message};
    }
    if(!await load())return {ok:false as const,message:"Die Änderung wurde geschrieben, die Ansicht konnte noch nicht sicher gelesen werden."};
    return {ok:true as const};
  };
  const reloadAgreement=useCallback(async()=>{
    if(!await load())throw new Error("CUSTOMER_AGREEMENT_SUMMARY_RELOAD_FAILED");
  },[load]);
  const reloadCustomer=useCallback(()=>load(true),[load]);
  const close=onClose??(fallbackHref?()=>router.replace(fallbackHref):storeClose);
  return <CustomerCardView key={customerId} state={state} standVom={state.standVom} onOpenOrder={onOpenOrder??storeOrder} onClose={close}
    complaintsPanel={state.kind==='data'&&!state.standVom?<ComplaintPanel filter={{customerId:resolvedId}} read={getComplaints} mayRecord={hasArea('auftraege')}/>:null}
    onSaveCustomer={hasArea("kunden")?save:undefined} onReloadCustomer={reloadCustomer} canManageMoney={hasArea("zahlungen")} canManageSupplierBank={hasArea("buchhaltung")} canDecide={hasArea("entscheiden")}
    takeover={takeover} initialEdit={mode==="fehlend"||mode==="uebernahme"||mode==="bearbeiten"} missingFirst={mode==="fehlend"} checkAddress={readCustomerAddressAction}
    onSaveAgreement={hasArea("zahlungen")?saveCustomerAgreementAction:undefined}
    onRevokeAgreement={hasArea("zahlungen")?revokeCustomerAgreementAction:undefined}
    onReload={hasArea("zahlungen")?reloadAgreement:undefined}
    onNewOrder={hasArea("eingang")?()=>{close();requestGlobalCreate({intent:"DIRECT_INTAKE",prefill:{customerId:resolvedId}})}:undefined}
    documentsPanel={state.kind==="data"?<>
      <DomainAttachmentPanel targetType="CUSTOMER" targetId={state.card.id} serverBusy={Boolean(state.standVom)}/>
      {!state.standVom?<CommunicationPanel targetType="CUSTOMER" targetId={state.card.id}/>:null}
    </>:null}/>;
}
