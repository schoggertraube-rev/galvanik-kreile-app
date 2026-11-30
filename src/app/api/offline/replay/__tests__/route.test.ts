// @vitest-environment node
import {expect,it,vi} from 'vitest';
import {POST} from '../route';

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
