import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {OfficePriorityCard} from '../OfficePriorityCard';

const readers=vi.hoisted(()=>({handoff:vi.fn(),intake:vi.fn()}));
vi.mock('@/app/warendurchlauf/actions',()=>({
  getGalvanikHandoffAttachmentOriginalAction:readers.handoff,
  getOrderIntakeAttachmentOriginalAction:readers.intake,
}));
afterEach(()=>{cleanup();vi.resetAllMocks();vi.unstubAllEnvs();});
const base='https://test.example.invalid';
const card={kategorie:'Jetzt wichtig',titel:'TEST Auftrag',begruendung:'TEST Teil',pigment:'zusage' as const,hauptaktion:null};
it('öffnet das zugeordnete gesicherte Teilefoto und entfernt es beim Wechsel auf einen Auftrag ohne Foto',async()=>{
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL',base);
  readers.handoff.mockResolvedValue({code:'OK',data:{downloadUrl:base+'/storage/v1/object/sign/item-photos/order-station-evidence/v1/test.jpg?token=test'}});
  const {rerender}=render(<OfficePriorityCard {...card} original={{receiptId:'TEST-1',part:'TEST Zierring',station:true}}/>);
  fireEvent.click(await screen.findByRole('button',{name:'TEST Zierring'}));
  expect(screen.getByRole('dialog',{name:'TEST Zierring'})).toBeVisible();
  expect(readers.handoff).toHaveBeenCalledExactlyOnceWith({receiptId:'TEST-1'});
  rerender(<OfficePriorityCard {...card}/>);
  expect(screen.queryByRole('img')).toBeNull();
});
it('verwendet den Eingangsleser und lässt fremde Bildquellen aus',async()=>{
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL',base);
  readers.intake.mockResolvedValue({code:'OK',data:{downloadUrl:'https://other.example.invalid/storage/v1/object/sign/item-photos/order-intake-evidence/v1/test.jpg?token=test'}});
  render(<OfficePriorityCard {...card} original={{receiptId:'TEST-2',part:'TEST Lasche',station:false}}/>);
  await waitFor(()=>expect(readers.intake).toHaveBeenCalledWith({receiptId:'TEST-2'}));
  expect(screen.queryByRole('img')).toBeNull();
});
