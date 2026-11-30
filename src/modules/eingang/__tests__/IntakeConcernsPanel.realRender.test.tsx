import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {IntakeMessages} from '../ui/IntakeMessages';
import type {IntakeMessagesPorts,IntakeMessagesResult} from '../messageContract';
import {IntakeConcernsPanel} from '../ui/IntakeConcernsPanel';
import type {IntakeMessage} from '../messageContract';

afterEach(cleanup);
function row(id:string,changes:Partial<IntakeMessage>={}):IntakeMessage{return {id,version:1,channel:'mail',direction:'rein',assignment:'hand',usage:'offen',senderName:'TEST Schmidt',senderAddress:'test@example.invalid',groupAddress:'test@example.invalid',subject:'TEST KV-Anfrage',text:'TEST Originalnachricht',at:'2026-11-08T10:00:00Z',customerId:'TEST-customer',customerName:'TEST Schmidt',customerType:'firma',orderId:null,orderKind:null,orderNumber:null,orderStation:null,goods:null,concerns:['kv_anfrage'],openConcerns:['kv_anfrage'],discardReason:null,createdBy:'TEST-actor',fileIds:[],...changes};}

it('uses the actual bound quote ID and keeps the original message accessible',()=>{
 const onQuote=vi.fn(),onMessage=vi.fn();const message=row('TEST-source',{orderKind:'kv',orderId:'TEST-existing-quote'});
 render(<IntakeConcernsPanel messages={[message]} canCreateQuote onQuote={onQuote} onMessage={onMessage} onPrepareQuote={vi.fn()}/>);
 fireEvent.click(screen.getByRole('button',{name:'KV öffnen'}));expect(onQuote).toHaveBeenCalledWith('TEST-existing-quote');
 fireEvent.click(screen.getByRole('button',{name:'Nachricht öffnen'}));expect(onMessage).toHaveBeenCalledWith(message);
 expect(screen.getByText('TEST Originalnachricht')).toBeInTheDocument();
});

it('does not turn an unbound quote request into an order when quote creation is not granted',()=>{
 const onPrepareQuote=vi.fn();render(<IntakeConcernsPanel messages={[row('TEST-no-grant')]} canCreateQuote={false} onQuote={vi.fn()} onMessage={vi.fn()} onPrepareQuote={onPrepareQuote}/>);
 expect(screen.queryByRole('button',{name:'KV aus Nachricht öffnen'})).toBeNull();expect(onPrepareQuote).not.toHaveBeenCalled();
 expect(screen.getByRole('button',{name:'Nachricht öffnen'})).toBeEnabled();
});

it.each(['OK','FORBIDDEN'] as const)('zeigt den Gerätestand bis zur Serverantwort %s',async code=>{
 const ports:IntakeMessagesPorts={list:vi.fn(),select:vi.fn(),finish:vi.fn(),reopen:vi.fn(),assignment:{read:vi.fn(),assign:vi.fn()}};
 let respond!:(value:IntakeMessagesResult)=>void;
 const remote=new Promise<IntakeMessagesResult>(resolve=>{respond=resolve;});
 render(<IntakeMessages ports={ports} readList={async(_filter,showDevice)=>{
  showDevice({code:'DEVICE',serverReadAt:'2026-11-30T11:15:00Z',messages:[{
   id:'TEST-gespeichert',sender:'TEST Absender',subject:'TEST Gerätebetreff',at:null,read:null,
  }]});
  return remote;
 }}/>);
 expect(await screen.findByText('TEST Gerätebetreff')).toBeVisible();
 expect(screen.getByText('Stand 12:15 · holt den neuen Stand')).toBeVisible();
 expect(screen.queryByText(/^(Un)?Gelesen$/i)).toBeNull();
 expect(screen.queryByText('TEST Originalnachricht')).toBeNull();
 expect(screen.queryByRole('button',{name:/TEST Gerätebetreff/})).toBeNull();
 await act(async()=>respond(code==='OK'?{code,messages:[row('TEST-live')],areas:['mails'],currentLogin:'TEST-actor'}:{code,message:'TEST Zugriff verweigert'}));
 expect(screen.queryByText('TEST Gerätebetreff')).toBeNull();
 expect(screen.queryByText('Stand 12:15 · holt den neuen Stand')).toBeNull();
 if(code==='OK')expect(screen.getByRole('button',{name:/TEST KV-Anfrage/})).toBeVisible();
 else expect(screen.getByText('TEST Zugriff verweigert')).toBeVisible();
});

it('AF19 selects the mail concern, never guesses between orders and retries the same real writer key',async()=>{
 const message=row('TEST-handover',{concerns:['abholung'],openConcerns:['abholung'],text:'Hole ich ab.'});
 const handover=vi.fn().mockResolvedValueOnce({code:'VALIDATION_ERROR',message:'TEST choose',choices:[{id:'TEST-order-a',number:'TEST A',version:7},{id:'TEST-order-b',number:'TEST B',version:9}]}).mockResolvedValueOnce({code:'OK',receipt:{orderId:'TEST-order-b',message:'TEST saved'},replayed:false});
 const ports:IntakeMessagesPorts={list:vi.fn<IntakeMessagesPorts['list']>(async()=>({code:'OK',messages:[message],areas:['mails','auftraege'],currentLogin:'TEST-actor'})),select:vi.fn<IntakeMessagesPorts['select']>(async()=>({code:'OK',capture:{id:message.id,version:2,text:message.text,customerId:message.customerId,orderId:null,assignment:'hand',usage:'offen',concerns:['abholung'],files:[]}})),handover,finish:vi.fn(),reopen:vi.fn(),assignment:{read:vi.fn(),assign:vi.fn()}};
 const opened=vi.fn((event:Event)=>event.preventDefault());window.addEventListener('kreile:oeffne',opened);
 try{render(<IntakeMessages ports={ports}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Übergabe eintragen'}));
 await screen.findByRole('dialog',{name:'Wähle den Auftrag zu dieser Mail'});
 expect(handover).toHaveBeenCalledTimes(1);const first=handover.mock.calls[0][0];expect(first).toMatchObject({sourceItemId:message.id,sourceVersion:2});expect(first.orderId).toBeUndefined();
 fireEvent.click(screen.getByRole('button',{name:'Übergabe für TEST B übernehmen'}));
 await waitFor(()=>expect(handover).toHaveBeenCalledTimes(2));expect(handover.mock.calls[1][0]).toEqual({...first,orderId:'TEST-order-b',expectedVersion:9});
 await waitFor(()=>expect(opened).toHaveBeenCalled());expect(opened.mock.calls.at(-1)?.[0]).toMatchObject({detail:{ziel:'auftrag',arg:'TEST-order-b'}});
 }finally{window.removeEventListener('kreile:oeffne',opened);}
});
