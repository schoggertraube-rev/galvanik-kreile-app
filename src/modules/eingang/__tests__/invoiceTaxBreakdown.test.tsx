import {webcrypto} from 'node:crypto';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {EMPTY_INVOICE_FIELDS,invoiceTaxBreakdown,type IncomingInvoice,type InvoicePorts,type InvoiceView} from '../invoiceContract';
import {IncomingInvoiceDialog} from '../ui/IncomingInvoiceDialog';

afterEach(cleanup);
it('binds telephone confirmation to the entered supplier IBAN',()=>{
 const supplier={id:'619ce600-ade5-4e8c-9138-60ec3eb9699f',name:'TEST Lieferant',iban:null,paymentTermDays:null};
 const initial:InvoiceView={item:{id:supplier.id,version:1,at:'2026-11-18T08:00:00Z',channel:'datei',sender:null},
  invoice:null,supplier,originals:[],fileId:supplier.id,uncertain:1,conflict:null,duplicate:null,
  fields:{...EMPTY_INVOICE_FIELDS,lieferantId:supplier.id,nummer:'TEST-1',datum:'2026-11-18',netto:'100,00',ust:'19,00',brutto:'119,00',iban:'DE02120300000000202051'}};
 const save=vi.fn(async()=>({code:'VALIDATION_ERROR' as const,message:'TEST'}));
 const ports:InvoicePorts={read:vi.fn(),save,status:vi.fn(),clarify:vi.fn(),searchSuppliers:vi.fn(),openOriginal:vi.fn(),createSupplier:vi.fn(),prepareFile:vi.fn(),finishFile:vi.fn(),openTask:vi.fn()};
 const {container}=render(<IncomingInvoiceDialog initial={initial} ports={ports} onClose={vi.fn()} onMessage={vi.fn()}/>);
 const confirmation=()=>container.querySelector<HTMLButtonElement>('button[data-spec-id="rechnungein.geprueft"]');
 expect(confirmation()).toHaveTextContent('Geprüft');
 fireEvent.click(confirmation()!);
 expect(save).not.toHaveBeenCalled();
 expect(confirmation()).toHaveTextContent('IBAN telefonisch bestätigt');
 fireEvent.click(confirmation()!);
 expect(confirmation()).toBeNull();
 const ibanField=container.querySelector<HTMLInputElement>('input[data-spec-id="rechnungein.iban"]');
 expect(ibanField).toBeInTheDocument();
 fireEvent.change(ibanField!,{target:{value:'DE89370400440532013000'}});
 expect(confirmation()).toHaveTextContent('IBAN telefonisch bestätigt');
});

it('keeps a payment draft through stored IBAN confirmation and saves it at the returned version',async()=>{
 const id='619ce600-ade5-4e8c-9138-60ec3eb9699f';
 const supplier={id,name:'TEST Lieferant',iban:null,paymentTermDays:null};
 const invoice:IncomingInvoice={id,nummer_intern:'TEST-1',item_id:id,file_id:id,seite_von:null,seite_bis:null,
  lieferant_id:id,nummer:'TEST-1',datum:'2026-11-18',netto:'100.00',ust:'19.00',brutto:'119.00',
  ust_saetze:null,faellig_am:'2026-11-25',iban:'DE02120300000000202051',iban_geprueft:false,
  zahlstatus:'offen',bezahlt_am:null,nachweis_file_id:null,verweis_id:null,dublette_grund:null,
  unklar_grund:null,aufgabe_id:null,ungueltig_grund:null,erfasst_von:id,erfasst_am:'2026-11-18T08:00:00Z',version:1};
 const initial:InvoiceView={item:{id,version:1,at:invoice.erfasst_am,channel:'datei',sender:null},
  invoice,supplier,originals:[],fileId:id,uncertain:0,conflict:null,duplicate:null,
  fields:{...EMPTY_INVOICE_FIELDS,lieferantId:id,nummer:'TEST-1',datum:'2026-11-18',netto:'100,00',ust:'19,00',brutto:'119,00',
   faelligAm:'2026-11-25',iban:'DE02120300000000202051'}};
 const status=vi.fn().mockResolvedValueOnce({code:'OK',invoice:{...invoice,iban_geprueft:true,version:2},replayed:false})
  .mockResolvedValueOnce({code:'OK',invoice:{...invoice,iban_geprueft:true,zahlstatus:'bezahlt',version:3},replayed:false});
 const prepareFile=vi.fn().mockResolvedValue({code:'OK',upload:null});
 const finishFile=vi.fn().mockResolvedValue({code:'OK',capture:{version:2}});
 const ports:InvoicePorts={read:vi.fn(),save:vi.fn(),status,clarify:vi.fn(),searchSuppliers:vi.fn(),openOriginal:vi.fn(),
  createSupplier:vi.fn(),prepareFile,finishFile,openTask:vi.fn()};
 const onClose=vi.fn();
 vi.stubGlobal('crypto',webcrypto);
 try{
  const {container}=render(<IncomingInvoiceDialog initial={initial} ports={ports} onClose={onClose} onMessage={vi.fn()}/>);
  const date=container.querySelector<HTMLInputElement>('input[data-spec-id="rechnungein.bezahlt_am"]')!;
  fireEvent.change(date,{target:{value:'2026-11-20'}});
  const file=new File(['TEST proof'],'TEST-Zahlungsnachweis.pdf',{type:'application/pdf'});
  Object.defineProperty(file,'arrayBuffer',{value:async()=>new Uint8Array([1]).buffer});
  fireEvent.change(container.querySelector('input[type="file"]')!,{target:{files:[file]}});
  await waitFor(()=>expect(screen.getByText('TEST-Zahlungsnachweis.pdf · gesichert')).toBeVisible());
  const proofId=finishFile.mock.calls[0][0];
  const confirmation=()=>container.querySelector('button[data-spec-id="rechnungein.geprueft"]');
  fireEvent.click(confirmation()!);
  await waitFor(()=>expect(confirmation()).toBeNull());
  expect(onClose).not.toHaveBeenCalled();
  expect(date.value).toBe('2026-11-20');
  expect(screen.getByText('TEST-Zahlungsnachweis.pdf · gesichert')).toBeVisible();
  expect(status.mock.calls[0][0]).toMatchObject({version:1,result:'offen',paidDate:null,proofFileId:null});
  fireEvent.click(container.querySelector('button[data-spec-id="rechnungein.als-bezahlt"]')!);
  await waitFor(()=>expect(status.mock.calls[1][0]).toMatchObject({
   version:2,result:'bezahlt',paidDate:'2026-11-20',proofFileId:proofId,fields:null,
  }));
  expect(status.mock.calls[1][0].clientKey).not.toBe(status.mock.calls[0][0].clientKey);
 }finally{vi.unstubAllGlobals();}
});

describe('S54e original VAT breakdown and leading total',()=>{
 const rates=[{satz:'19.00',netto:'100.00',ust:'19.00'},{satz:'7.00',netto:'100.00',ust:'7.00'}];
 it('retains every source rate and allows exactly one cent difference',()=>{
  expect(invoiceTaxBreakdown(rates,'26.00')).toEqual({rates,warning:false});
  expect(invoiceTaxBreakdown(rates,'26.01')).toEqual({rates,warning:false});
 });
 it('retains no rate list when the checked total differs by more than one cent',()=>{
  expect(invoiceTaxBreakdown(rates,'26.02')).toEqual({rates:null,warning:true});
  expect(invoiceTaxBreakdown(rates,'')).toEqual({rates:null,warning:true});
 });
 it('does not manufacture a zero VAT list for absent originals or malformed rows',()=>{
  expect(invoiceTaxBreakdown(undefined,'19.00')).toEqual({rates:null,warning:false});
  expect(invoiceTaxBreakdown(null,'0.00')).toEqual({rates:null,warning:false});
  expect(invoiceTaxBreakdown([{satz:'19',netto:'100',ust:'bad'}],'19.00')).toEqual({rates:null,warning:true});
 });
 it('shows the exact PL warning in the existing dialog without adding editable VAT rows',()=>{
  // Explicit isolated synthetic view/ports; actual original/DB save is covered by E6.
  const initial:InvoiceView={item:{id:'619ce600-ade5-4e8c-9138-60ec3eb9699f',version:1,at:'2026-11-18T08:00:00Z',channel:'datei',sender:null},invoice:null,supplier:null,originals:[],fileId:null,
   fields:{...EMPTY_INVOICE_FIELDS,netto:'100.00',ust:'19.00',brutto:'119.00'},uncertain:0,conflict:null,duplicate:null,taxRateWarning:'Steuersätze passen nicht zur Gesamt-USt · prüf die Rechnung'};
  const ports:InvoicePorts={read:vi.fn(),save:vi.fn(),status:vi.fn(),clarify:vi.fn(),searchSuppliers:vi.fn(),openOriginal:vi.fn(),createSupplier:vi.fn(),prepareFile:vi.fn(),finishFile:vi.fn(),openTask:vi.fn()};
  render(<IncomingInvoiceDialog initial={initial} ports={ports} onClose={vi.fn()} onMessage={vi.fn()}/>);
  expect(screen.getByText('Steuersätze passen nicht zur Gesamt-USt · prüf die Rechnung')).toBeVisible();
  expect(screen.queryByRole('textbox',{name:'Steuersatz'})).not.toBeInTheDocument();
  expect(ports.save).not.toHaveBeenCalled();
 });
});
