import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {readDeviceFirst} from '../serverReachability';

const later=<T>(value:T,ms:number)=>()=>new Promise<T>(resolve=>setTimeout(()=>resolve(value),ms));

beforeEach(()=>{
 vi.useFakeTimers();
 vi.spyOn(navigator,'onLine','get').mockReturnValue(true);
});
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});

describe('readDeviceFirst',()=>{
 it('zeigt den schnelleren Gerätestand einmal und liefert anschließend den Serverstand',async()=>{
  const show=vi.fn();
  const read=readDeviceFirst(later('Server',500),later('Gerät',20),true,show);
  await vi.advanceTimersByTimeAsync(20);
  expect(show).toHaveBeenCalledExactlyOnceWith('Gerät');
  await vi.advanceTimersByTimeAsync(480);
  await expect(read).resolves.toEqual({value:'Server',source:'online'});
  expect(show).toHaveBeenCalledTimes(1);
 });

 it('verwirft einen Gerätestand, der nach dem Serverstand eintrifft',async()=>{
  const show=vi.fn();
  const read=readDeviceFirst(later('Server',20),later('Gerät',500),true,show);
  await vi.advanceTimersByTimeAsync(500);
  await expect(read).resolves.toEqual({value:'Server',source:'online'});
  expect(show).not.toHaveBeenCalled();
 });

 it('behält den Gerätestand bei festgestelltem Netzausfall',async()=>{
  const online=async()=>{
   await later(null,50)();
   vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
   throw new TypeError('Netzfehler');
  };
  const read=readDeviceFirst(online,later('Gerät',20),true,vi.fn());
  await vi.advanceTimersByTimeAsync(50);
  await expect(read).resolves.toEqual({value:'Gerät',source:'device'});
 });

 it('behält den Gerätestand bei einem Netzfehler vor der Statusänderung',async()=>{
  const online=async()=>{await later(null,50)();throw new Error('Netzfehler');};
  const read=readDeviceFirst(online,later('Gerät',20),true,vi.fn());
  const result=read.catch((error:unknown)=>error);
  await vi.advanceTimersByTimeAsync(50);
  await expect(result).resolves.toEqual({value:'Gerät',source:'device'});
 });

 it.each([true,false])('berücksichtigt den Netzstatus bei einer UNAVAILABLE-Rückgabe (online=%s)',async reachable=>{
  const unavailable={code:'UNAVAILABLE',message:'Nachrichten konnten nicht geladen werden.'};
  const device={code:'DEVICE',messages:[]};
  const online=async()=>{
   await later(null,50)();
   vi.spyOn(navigator,'onLine','get').mockReturnValue(reachable);
   return unavailable;
  };
  const read=readDeviceFirst<typeof unavailable|typeof device>(online,later(device,20),true,vi.fn());
  await vi.advanceTimersByTimeAsync(50);
  await expect(read).resolves.toEqual(reachable?{value:unavailable,source:'online'}:{value:device,source:'device'});
 });

 it.each([{status:401},{status:403},{status:409},{code:'CONFLICT'}])('reicht den Fachfehler %j bei Netzausfall durch',async reason=>{
  const denied=Object.assign(new Error('Fachfehler'),reason);
  const online=async()=>{
   await later(null,50)();
   vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
   throw denied;
  };
  const read=readDeviceFirst(online,later('Gerät',20),true,vi.fn());
  const check=expect(read).rejects.toBe(denied);
  await vi.advanceTimersByTimeAsync(50);
  await check;
 });

 it('liest bei abgeschaltetem Gerätestand ausschließlich vom Server',async()=>{
  const device=vi.fn(),show=vi.fn();
  await expect(readDeviceFirst(async()=>'Server',device,false,show)).resolves.toEqual({value:'Server',source:'online'});
  expect(device).not.toHaveBeenCalled();
  expect(show).not.toHaveBeenCalled();
 });

 it('liest bei bekanntem Netzausfall ausschließlich vom Gerät',async()=>{
  vi.spyOn(navigator,'onLine','get').mockReturnValue(false);
  const online=vi.fn(),show=vi.fn();
  await expect(readDeviceFirst(online,async()=>'Gerät',true,show)).resolves.toEqual({value:'Gerät',source:'device'});
  expect(online).not.toHaveBeenCalled();
  expect(show).not.toHaveBeenCalled();
 });
});
