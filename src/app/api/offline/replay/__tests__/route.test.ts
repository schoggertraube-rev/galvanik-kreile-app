// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {POST} from '../handler';

const replay=vi.hoisted(()=>vi.fn());
vi.mock('@/app/actions/offlineWorkshop.actions',()=>({replayOfflineWorkshopAction:replay}));
vi.mock('@/lib/offline/pendingStore',()=>({isPendingWorkshopOriginal:()=>true}));

it('returns a command-level unavailability as a completed exchange',async()=>{
 replay.mockResolvedValueOnce({code:'UNAVAILABLE'});
 const response=await POST(new Request('http://127.0.0.1/api/offline/replay',{
  method:'POST',
  headers:{origin:'http://127.0.0.1','sec-fetch-site':'same-origin','content-type':'application/json'},
  body:JSON.stringify({scope:'TEST scope',original:{id:'TEST original'}}),
 }));
 expect(response.status).toBe(200);
 expect(await response.json()).toEqual({code:'UNAVAILABLE'});
});

it.each([
 ['http://127.0.0.1:3318','127.0.0.1:3318','same-origin',200],
 ['http://localhost:3318','127.0.0.1:3318','same-origin',403],
 ['http://127.0.0.1:3318','127.0.0.1:3318','same-site',403],
 ['http://127.0.0.1:3319','127.0.0.1:3319','same-origin',403],
])('checks the exact transport origin (%s, %s, %s)',async(origin,host,site,status)=>{
 replay.mockClear();
 replay.mockResolvedValue({code:'UNAVAILABLE'});
 const response=await POST(new NextRequest('http://127.0.0.1:3318/api/offline/replay',{
  method:'POST',
  headers:{origin,host,'sec-fetch-site':site,'content-type':'application/json'},
  body:JSON.stringify({scope:'TEST scope',original:{id:'TEST original'}}),
 }));
 expect(response.status).toBe(status);
 expect(replay).toHaveBeenCalledTimes(status===200?1:0);
});
