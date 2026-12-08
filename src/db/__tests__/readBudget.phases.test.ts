// @vitest-environment node
// Controlled checks for diagnostics and transaction admission.
import {afterEach,expect,it,vi} from 'vitest';
import {logPageReadPhase,PageReadTimeout,withAuthorizationReadBudget,withPageReadBudget,withPageReadPhase,withPageReadQueryLimits} from '../readBudget';
afterEach(()=>vi.restoreAllMocks());
it.each(['auth.candidates','auth.tx','auth.bcrypt','auth.last_seen','today.model.read','today.model.compose','today.refresh','rsc.bytes'])('records E0 phase %s exactly once without serializing its result',async phase=>{
 const output=vi.spyOn(console,'info').mockImplementation(()=>{});
 const result={code:'OK',privateValue:'TEST must never enter diagnostics'};
 const work=vi.fn(async()=>result);
 expect(await withPageReadPhase(phase,work)).toBe(result);
 expect(work).toHaveBeenCalledOnce();expect(output).toHaveBeenCalledOnce();
 expect(output.mock.calls[0][0]).toBe('[PAGE_READ_PHASE]');
 expect(JSON.parse(String(output.mock.calls[0][1]))).toMatchObject({phase,durationMs:expect.any(Number),counts:{ok:1,failed:0}});
 expect(JSON.stringify(output.mock.calls)).not.toContain(result.privateValue);
});
it('keeps the original work result and error when the diagnostic sink fails',async()=>{
 const output=vi.spyOn(console,'info').mockImplementation(()=>{throw Error('TEST sink unavailable');});
 const failure=vi.spyOn(console,'error').mockImplementation(()=>{});
 const result={code:'OK'};expect(await withPageReadPhase('auth.tx',()=>result)).toBe(result);
 const error=new Error('TEST original failure');await expect(withPageReadPhase('auth.tx',()=>{throw error;})).rejects.toBe(error);
 expect(output).toHaveBeenCalledTimes(2);expect(failure.mock.calls).toEqual([['[PAGE_READ_DIAGNOSTIC_FAILED]'],['[PAGE_READ_DIAGNOSTIC_FAILED]']]);
});
it('records only the measured RSC byte count, never a response body',()=>{
 const output=vi.spyOn(console,'info').mockImplementation(()=>{});
 logPageReadPhase('rsc.bytes',Date.now(),{bytes:1234});
 expect(JSON.parse(String(output.mock.calls[0][1]))).toMatchObject({phase:'rsc.bytes',counts:{bytes:1234}});
});
it('marks an unreadable diagnostic object without adding a second business error',async()=>{
 const output=vi.spyOn(console,'info').mockImplementation(()=>{});
 const logged=vi.spyOn(console,'error').mockImplementation(()=>{});
 const failure=new Proxy({},{getOwnPropertyDescriptor:()=>{throw Error('TEST private diagnostic trap');}});
 await expect(withPageReadPhase('auth.candidates',()=>{throw failure;})).rejects.toBe(failure);
 expect(logged).not.toHaveBeenCalled();expect(output).toHaveBeenCalledOnce();
 expect(JSON.parse(String(output.mock.calls[0][1]))).toMatchObject({phase:'auth.candidates',counts:{failed:1,error_metadata_failed:1},codes:[],names:[],reasons:[]});
});

it('removes expired rights reads before they reach the native pool',async()=>{
 vi.useFakeTimers();
 let release!:()=>void;
 const held=new Promise<void>(resolve=>{release=resolve;});
 const connection={unsafe:()=>Promise.resolve([])};
 const native={begin:vi.fn((read:(transaction:typeof connection)=>Promise<unknown>)=>read(connection))};
 const client=withPageReadQueryLimits(native,1);
 const holder=withPageReadBudget(()=>client.begin(()=>held),3000);
 try{
  await vi.advanceTimersByTimeAsync(0);
  const error=expect(withAuthorizationReadBudget(()=>client.begin(async()=>1))).rejects.toBeInstanceOf(PageReadTimeout);
  await vi.advanceTimersByTimeAsync(1000);
  await error;
  expect(native.begin).toHaveBeenCalledTimes(1);
  release();
  await holder;
  await expect(withAuthorizationReadBudget(()=>client.begin(async()=>2))).resolves.toBe(2);
  expect(native.begin).toHaveBeenCalledTimes(2);
 }finally{
  release();
  await holder.catch(()=>{});
  vi.useRealTimers();
 }
});
