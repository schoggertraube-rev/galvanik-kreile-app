import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {EMPTY_INVOICE_FIELDS,invoiceTaxBreakdown,type InvoicePorts,type InvoiceView} from '../invoiceContract';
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
