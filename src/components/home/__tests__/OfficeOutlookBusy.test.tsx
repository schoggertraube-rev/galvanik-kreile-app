import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {OfficeOutlookBusy} from '../OfficeOutlookBusy';

const actions=vi.hoisted(()=>({readTodayOutlookAction:vi.fn()}));
vi.mock('@/app/actions/today.actions',()=>actions);

describe('Outlook-Belegung im Tagesband',()=>{
 beforeEach(()=>actions.readTodayOutlookAction.mockReset());

 it('zeigt den echten leeren Konfigurationsstand ohne erfundene Termine',async()=>{
  actions.readTodayOutlookAction.mockResolvedValue({code:'UNCONFIGURED'});
  render(<OfficeOutlookBusy period="today"/>);
  expect(await screen.findByText('Keine Kalenderquelle eingerichtet.')).toBeVisible();
  expect(actions.readTodayOutlookAction).toHaveBeenCalledWith('today');
 });

 it('zeigt belegte Intervalle und lädt einen fehlgeschlagenen Stand neu',async()=>{
  actions.readTodayOutlookAction
   .mockResolvedValueOnce({code:'UNAVAILABLE',message:'TEST'})
   .mockResolvedValueOnce({code:'OK',data:[{start:'2027-06-10T08:30:00.000Z',end:'2027-06-10T09:00:00.000Z',title:'Kundentermin'}]});
  const {container}=render(<OfficeOutlookBusy period="week"/>);
  fireEvent.click(await screen.findByRole('button',{name:'Neu laden'}));
  expect(await screen.findByText(/Kundentermin/)).toBeVisible();
  await waitFor(()=>expect(actions.readTodayOutlookAction).toHaveBeenCalledTimes(2));
  expect([...container.querySelectorAll('time')].map(node=>node.getAttribute('datetime')))
   .toEqual(['2027-06-10T08:30:00.000Z','2027-06-10T09:00:00.000Z']);
 });
});
