import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {DayCalendarSettings} from '../DayCalendarSettings';

const actions=vi.hoisted(()=>({readDayCalendarSettingsAction:vi.fn(),saveDayCalendarSettingsAction:vi.fn()}));
vi.mock('@/app/actions/settings.actions',()=>actions);

describe('Kalenderquelle für den Tagesplan',()=>{
 beforeEach(()=>{
  actions.readDayCalendarSettingsAction.mockReset().mockResolvedValue({code:'OK',source:{calendarId:null,showTitles:false}});
  actions.saveDayCalendarSettingsAction.mockReset().mockResolvedValue({code:'OK'});
 });

 it('speichert nur gegen den gelesenen Firmenstand',async()=>{
  render(<DayCalendarSettings/>);
  const id=await screen.findByLabelText('Kalender-ID im verbundenen Postfach');
  fireEvent.change(id,{target:{value:'calendar-1'}});
  fireEvent.click(screen.getByLabelText('Termintitel anzeigen'));
  fireEvent.click(screen.getByRole('button',{name:'Kalenderquelle speichern'}));
  await waitFor(()=>expect(actions.saveDayCalendarSettingsAction).toHaveBeenCalledWith(
   {calendarId:null,showTitles:false},{calendarId:'calendar-1',showTitles:true},
  ));
  expect(await screen.findByText(/Kalenderquelle gespeichert/)).toBeVisible();
 });
});
