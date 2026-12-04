import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';

const ports=vi.hoisted(()=>({search:vi.fn()}));
vi.mock('@/app/actions/search.actions',()=>({searchTenantAction:ports.search}));

import {useOverlayStore} from '@/lib/overlayStore';
import {OrderScannerDialog} from '../OrderScannerDialog';

beforeEach(()=>{ports.search.mockReset();useOverlayStore.getState().closeAll();});
afterEach(()=>cleanup());

it('öffnet den real gefundenen Auftrag aus dem gedruckten KREILE-Code',async()=>{
  ports.search.mockResolvedValue({code:'OK',query:'A-2026-0042',checkedSources:['Auftragsbestand'],checkedAt:'2026-12-03T08:00:00.000Z',coverage:{returnedHits:1,matchingHitsAtLeast:1,truncated:false},hits:[{
    type:'ORDER',id:'order-42',title:'TEST Auftrag',subtitle:'A-2026-0042',status:'angenommen',matchField:'orderNumber',source:'Auftragsbestand',matchLabel:'Auftragsnummer',matchValue:'A-2026-0042',context:'A-2026-0042 · TEST Kunde',href:'/orders/order-42',actionLabel:'Auftragskarte öffnen',
  }]});
  const onOpenChange=vi.fn();
  render(<OrderScannerDialog open opener={null} onOpenChange={onOpenChange}/>);
  fireEvent.change(screen.getByLabelText('Auftragsnummer oder QR-Link'),{target:{value:'KREILE:A-2026-0042'}});
  fireEvent.click(screen.getByRole('button',{name:'Öffnen'}));
  await waitFor(()=>expect(useOverlayStore.getState().stack).toEqual([{type:'order',id:'order-42'}]));
  expect(ports.search).toHaveBeenCalledWith('A-2026-0042');
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('öffnet keinen fremden QR-Link',async()=>{
  render(<OrderScannerDialog open opener={null} onOpenChange={vi.fn()}/>);
  fireEvent.change(screen.getByLabelText('Auftragsnummer oder QR-Link'),{target:{value:'https://example.invalid/orders/order-42'}});
  fireEvent.click(screen.getByRole('button',{name:'Öffnen'}));
  expect(await screen.findByText('Der QR-Code enthält keinen Auftrag.')).toBeVisible();
  expect(ports.search).not.toHaveBeenCalled();
  expect(useOverlayStore.getState().stack).toEqual([]);
});
