import {describe,expect,it} from 'vitest';
import {readTodayDeviceResponse} from '../refreshDeviceToday';

const etag='"'+'a'.repeat(64)+'"';
const serverReadAt='2026-12-01T12:00:00.000Z';
const unchanged=()=>new Response(null,{status:304,headers:{ETag:etag,'X-Kreile-Read-At':serverReadAt}});

describe('Dein Tag im Gerätestand',()=>{
 it('übernimmt die bedingte Antwort nur für den angefragten ETag',async()=>{
  await expect(readTodayDeviceResponse(unchanged(),etag)).resolves.toEqual({code:'UNCHANGED',etag,serverReadAt});
  await expect(readTodayDeviceResponse(unchanged())).resolves.toEqual({code:'UNAVAILABLE'});
  await expect(readTodayDeviceResponse(unchanged(),'"'+'b'.repeat(64)+'"')).resolves.toEqual({code:'UNAVAILABLE'});
 });

 it('unterscheidet fehlende Sitzung, fehlendes Recht und ausgefallene Quelle',async()=>{
  for(const [status,code] of [[401,'UNAUTHENTICATED'],[403,'FORBIDDEN'],[503,'UNAVAILABLE']] as const){
   await expect(readTodayDeviceResponse(new Response(null,{status}))).resolves.toEqual({code});
  }
 });
});
