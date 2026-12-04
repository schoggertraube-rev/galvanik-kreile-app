'use client';

import Image from 'next/image';
import {useState} from 'react';
import {useOrderPartPhoto} from '@/components/attachments/useOrderPartPhoto';
import type {TodayOrderScheduleRow} from '@/lib/today/todayDashboardPolicy';
import {TODAY_MODEL_COPY} from '@/ui/situationCatalog';
import {GlasDialog} from '@/ui/kr/design-final/GlasDialog';
import {Icon} from '@/ui/kr';
import {Prioritaetskarte,type PrioritaetskarteProps} from '@/ui/kr/design-final/Tagescockpit';
import styles from './OfficePriorityCard.module.css';

type PartPhoto=NonNullable<TodayOrderScheduleRow['photo']>;

export function OfficePriorityCard({original,orderId,orderNumber,customerName,onOpenOrder,onAddPhoto,...card}:PrioritaetskarteProps & {
  original?:PartPhoto;
  orderId?:string;
  orderNumber?:string;
  customerName?:string|null;
  onOpenOrder?:(orderId:string)=>void;
  onAddPhoto?:(orderId:string)=>void;
}) {
  const src=useOrderPartPhoto(original);
  const [opener,setOpener]=useState<HTMLButtonElement|null>(null);
  const [expanded,setExpanded]=useState(false);
  const photo=original && src ? {
    src,alt:original.part,hinweis:[TODAY_MODEL_COPY.photo,orderNumber].filter(Boolean).join(' · '),
    onOpen:(button:HTMLButtonElement)=>{setOpener(button);setExpanded(true);},
  }:undefined;
  const title=[customerName,original?.part].filter(Boolean).join(' · ');
  return <div className={styles.scope}>
    <Prioritaetskarte {...card} foto={photo}/>
    {photo && <GlasDialog offen={expanded} oeffner={opener} titel={title||original!.part} beschreibung={[orderNumber,'Bild'].filter(Boolean).join(' · ')}
      dataSpecId="foto" groesse="breit" schliessenText={TODAY_MODEL_COPY.close} schliessenSymbol={<Icon name="x" />}
      kopfAktionen={orderId&&onOpenOrder?<nav className={styles.links} aria-label={TODAY_MODEL_COPY.photoView.targets}>{orderNumber?<button type="button" onClick={()=>onOpenOrder(orderId)}>{orderNumber}</button>:null}<button type="button" onClick={()=>onOpenOrder(orderId)}>{TODAY_MODEL_COPY.photoView.record}</button></nav>:null}
      fuss={<div className={styles.footer}>{orderId&&orderNumber&&onOpenOrder?<button type="button" onClick={()=>onOpenOrder(orderId)}>{`${TODAY_MODEL_COPY.photoView.order} ${orderNumber}`}</button>:<span/>}{orderId&&onAddPhoto?<button type="button" className={styles.add} onClick={()=>onAddPhoto(orderId)}><Icon name="camera"/>{TODAY_MODEL_COPY.photoView.add}</button>:null}</div>}
      onSchliessen={()=>setExpanded(false)} onGeschlossen={()=>setOpener(null)}>
      {opener && <article className={styles.photoCard} aria-label={TODAY_MODEL_COPY.photoView.imageLabel}><header><span><b>{original!.part}</b><small>{original!.station?TODAY_MODEL_COPY.photoView.workshop:TODAY_MODEL_COPY.photoView.intake}</small></span><a href={photo.src} target="_blank" rel="noreferrer" title={TODAY_MODEL_COPY.photoView.originalSizeTitle}>{TODAY_MODEL_COPY.photoView.originalSize}</a></header>
        <div className={styles.image}><Image src={photo.src} alt={photo.alt} width={960} height={720} unoptimized/></div></article>}
    </GlasDialog>}
  </div>;
}
