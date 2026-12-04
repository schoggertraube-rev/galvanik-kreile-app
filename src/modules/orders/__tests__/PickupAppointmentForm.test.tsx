import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {describe,expect,it,vi} from 'vitest';
import {PickupAppointmentForm,pickupInstants} from '../ui/PickupAppointmentForm';

describe('Abholvereinbarung in der Betriebszeitzone',()=>{
 it('erhält beide Stunden im Herbst und verwirft die übersprungene Stunde im Frühjahr',()=>{
  expect(pickupInstants('2027-10-31','02:30')).toEqual(['2027-10-31T00:30:00.000Z','2027-10-31T01:30:00.000Z']);
  expect(pickupInstants('2027-03-28','02:30')).toEqual([]);
 });
 it('ergänzt den Datumsbeleg um die tatsächlich gewählte Uhrzeit',async()=>{
  const save=vi.fn().mockResolvedValue(undefined);
  render(<PickupAppointmentForm current={{date:'2027-06-10',channel:'telefon'}} save={save}/>);
  fireEvent.click(screen.getByText(/Abholtermin ändern/));
  const submit=screen.getByRole('button',{name:'Abholtermin speichern'});
  fireEvent.click(submit);
  await waitFor(()=>expect(save).toHaveBeenCalledWith({date:'2027-06-10',channel:'telefon'}));
  fireEvent.change(screen.getByLabelText(/Uhrzeit/),{target:{value:'10:30'}});
  fireEvent.click(submit);
  await waitFor(()=>expect(save).toHaveBeenCalledWith({date:'2027-06-10',channel:'telefon',startsAt:'2027-06-10T08:30:00.000Z'}));
 });
});
