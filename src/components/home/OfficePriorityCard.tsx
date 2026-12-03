'use client';

import Image from 'next/image';
import {useEffect,useState} from 'react';
import type {TodayOrderScheduleRow} from '@/lib/today/todayDashboardPolicy';
import {TODAY_MODEL_COPY} from '@/ui/situationCatalog';
import {GlasDialog} from '@/ui/kr/design-final/GlasDialog';
import {Prioritaetskarte,type PrioritaetskarteProps} from '@/ui/kr/design-final/Tagescockpit';

type PartPhoto=NonNullable<TodayOrderScheduleRow['photo']>;

export function OfficePriorityCard({original,orderNumber,...card}:PrioritaetskarteProps & {
  original?:PartPhoto;
  orderNumber?:string;
}) {
  const [image,setImage]=useState<{receiptId:string;url:string}|null>(null);
  const [opener,setOpener]=useState<HTMLButtonElement|null>(null);
  const [expanded,setExpanded]=useState(false);
  const receiptId=original?.receiptId, station=original?.station;
  useEffect(()=>{
    if(!receiptId)return;
    let current=true;
    async function load() {
      const actions=await import('@/app/warendurchlauf/actions');
      if(!current || !receiptId)return;
      const read=station?actions.getGalvanikHandoffAttachmentOriginalAction:actions.getOrderIntakeAttachmentOriginalAction;
      const result=await read({receiptId});
      if(!current || result.code!=='OK')return;
      const base=process.env.NEXT_PUBLIC_SUPABASE_URL;
      const url=new URL(result.data.downloadUrl);
      const prefix=station?'order-station-evidence':'order-intake-evidence';
      if(base && url.origin===new URL(base).origin && !url.username && !url.password &&
        url.pathname.startsWith('/storage/v1/object/sign/item-photos/'+prefix+'/v1/') && url.searchParams.get('token')){
        setImage({receiptId,url:url.href});
      }
    }
    void load().catch(()=>{/* The order and its action remain usable without a photo. */});
    return ()=>{current=false;};
  },[receiptId,station]);

  const photo=original && original.receiptId===image?.receiptId ? {
    src:image.url,alt:original.part,hinweis:[TODAY_MODEL_COPY.photo,orderNumber].filter(Boolean).join(' · '),
    onOpen:(button:HTMLButtonElement)=>{setOpener(button);setExpanded(true);},
  }:undefined;
  return <>
    <Prioritaetskarte {...card} foto={photo}/>
    {photo && <GlasDialog offen={expanded} oeffner={opener} titel={original!.part} beschreibung={orderNumber}
      schliessenText={TODAY_MODEL_COPY.close} onSchliessen={()=>setExpanded(false)} onGeschlossen={()=>setOpener(null)}>
      {opener && <Image src={photo.src} alt={photo.alt} width={960} height={720} unoptimized
        style={{inlineSize:'100%',blockSize:'auto',objectFit:'contain'}}/>}
    </GlasDialog>}
  </>;
}
