// @vitest-environment node
// Native IDB + real Actions/Auth/DB source replies. TEST bridge HTML is only
// transport: no Next cold-start, whole-app/24h or physical tablet proof.
import {it,expect,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {build} from 'esbuild';
const tenant=vi.hoisted(()=>'TEST-ablauf-'+globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant',()=>({KREILE_TENANT_SLUG:tenant}));
import {KREILE_TENANT_SLUG} from '@/lib/tenant';
import {full,withRequest} from '../../../e2e/ablauf/replayHarness';
import {customerFixture,intakeOrderFixture} from '../../../e2e/ablauf/orderFixture';
import {getLiveOrderCardAction} from '@/app/actions/orders.actions';
import {getOrdersDb} from '@/lib/server/ordersListRead';
import {getCustomersDb} from '@/lib/server/customersListRead';
import {getCustomerSummaryAction} from '@/app/actions/customers.actions';
import {listOpenQuotesAction,readQuoteAction} from '@/app/actions/quotes.actions';
import {getIntakeMessagesAction} from '@/app/actions/eingang.actions';
import {todayDevicePort} from '../../../e2e/ablauf/todayDevicePort';
import {COOKIE_NAME,getSecretKey,signAppSession} from '@/lib/server/appSession';
import {offlinePartition} from '@/lib/server/offlinePartition';
import {collectDeviceStand} from '@/lib/offline/collectDeviceStand';
if(!process.env.DATABASE_URL||process.env.DATABASE_URL!==process.env.H18_EXPECTED_DATABASE_URL||!['127.0.0.1','localhost'].includes(new URL(process.env.DATABASE_URL).hostname)||new URL(process.env.DATABASE_URL).pathname!=='/postgres'||!tenant.startsWith('TEST-'))throw Error('TEST_OWN_LOOPBACK_REQUIRED');
it.skipIf(!process.env.KREILE_PLAYWRIGHT_CLI_JS)('S06 native complete-cache transaction seals generation and rolls back the last receipt without touching originals',async()=>{
 const cookie=signAppSession({userId:full.actorId,tenantId:KREILE_TENANT_SLUG,role:full.role,displayName:'TEST full cache actor',issuedAt:full.actorIssuedAt,expiresAt:Date.now()+5*60_000},getSecretKey());
 const request=<T>(work:()=>Promise<T>)=>withRequest(`${COOKIE_NAME}=${cookie}`,work),source=await request(getOrdersDb);if(!source.ok||!source.cacheLoginScope)throw Error('TEST_FULL_SOURCE_AUTH');
 const scope=offlinePartition({tenantId:KREILE_TENANT_SLUG,userId:full.actorId}),login=source.cacheLoginScope,noteId=randomUUID();
 const ports={orders:{list:()=>request(getOrdersDb),read:(id:string)=>request(()=>getLiveOrderCardAction({orderId:id}))},customers:{list:()=>request(getCustomersDb),read:(id:string)=>request(()=>getCustomerSummaryAction({customerId:id}))},quotes:{list:()=>request(()=>listOpenQuotesAction({purpose:'device'})),read:(id:string)=>request(()=>readQuoteAction({quoteId:id,purpose:'operations'}))},messages:{read:()=>request(()=>getIntakeMessagesAction({purpose:'device'}))},today:{read:()=>request(todayDevicePort)},currentScope:()=>scope};
 const compiled=await build({stdin:{contents:`export * from './src/lib/offline/pendingStore.ts';export * from './src/lib/offline/devicePortRead.ts';export {refreshDeviceStand} from './src/lib/offline/collectDeviceStand.ts';export {fetchDeviceToday} from './src/lib/offline/refreshDeviceToday.ts';export {removeCacheScopeMarker} from './src/lib/offline/cacheScopeMarker.ts';export {searchDeviceStand} from './src/lib/offline/searchDeviceStand';`,resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'browser',loader:{'.css':'empty','.module.css':'empty'}});
 const calls:string[]=[];
 const testEtag='"'+'a'.repeat(64)+'"';
 const server=createServer(async(req,res)=>{
  if(req.url==='/api/heute/modell?nur=veraltet'){
   // Hold the fixture revision fixed to test a real 304 with native IndexedDB.
   if(req.headers['if-none-match']!==testEtag||req.headers['x-kreile-login-scope']!==login){
    res.writeHead(400).end();return;
   }
   res.writeHead(304,{ETag:testEtag,'X-Kreile-Read-At':new Date().toISOString()}).end();return;
  }
  if(req.url?.startsWith('/port?')){
   try{
    const query=new URL(req.url,'http://127.0.0.1').searchParams,name=query.get('name'),id=query.get('id');if(!name)throw Error('TEST_SOURCE_NAME');calls.push(name);
    const read=name==='orders'?await ports.orders.list():name==='order'&&id?await ports.orders.read(id):name==='customers'?await ports.customers.list():name==='customer'&&id?await ports.customers.read(id):name==='quotes'?await ports.quotes.list():name==='quote'&&id?await ports.quotes.read(id):name==='messages'?await ports.messages.read():name==='today'?await ports.today.read():null;
    if(!read)throw Error('TEST_UNKNOWN_SOURCE');res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(name==='today'&&'code' in read&&read.code==='OK'?{...read,etag:testEtag}:read));
   }catch{res.statusCode=500;res.end(JSON.stringify({code:'SOURCE_INCOMPLETE'}));}return;
  }
  if(req.url?.startsWith('/source?')){try{const generation=Number(new URL(req.url,'http://127.0.0.1').searchParams.get('generation'));if(!Number.isSafeInteger(generation)||generation<1)throw Error('TEST_GENERATION_REQUIRED');const read=await collectDeviceStand({scope,loginScope:login,generation},ports);res.setHeader('Content-Type','application/json');res.end(JSON.stringify(read));}catch(error){res.statusCode=500;res.end(JSON.stringify({code:'SOURCE_INCOMPLETE',testError:error instanceof Error?error.name:'UnknownError'}));}return;}
  res.setHeader('Content-Type',req.url==='/cache.mjs'?'text/javascript':'text/html');res.end(req.url==='/cache.mjs'?compiled.outputFiles[0].text:'<!doctype html><title>TEST native complete cache transport</title>');
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();if(!address||typeof address==='string')throw Error('TEST_LOOPBACK');
 const execute=promisify(execFile),session='TEST-full-cache-'+randomUUID();
 const cli=async(args:string[])=>{const result=await execute(process.execPath,[process.env.KREILE_PLAYWRIGHT_CLI_JS!,`-s=${session}`,...args],{timeout:90000,maxBuffer:1024*1024}).catch(error=>{throw Error('TEST_BROWSER_COMMAND:'+String(error.stdout??error.message).slice(0,2000));});if(result.stdout.includes('### Error'))throw Error('TEST_BROWSER_FAILED:'+result.stdout.slice(0,1200));return result;};
 try{
  await cli(['open',`http://127.0.0.1:${address.port}/TEST`]);
  const empty=await cli(['eval',`async()=>{const p=await import('/cache.mjs');window.TESTcache=p;document.cookie='kreile_offline_cache_scope=${login}; Path=/';await p.changePendingShellMetadata('${scope}','${login}',null,true);await p.retainPendingOriginal('${scope}',{id:'${noteId}',itemId:'${noteId}',kind:'note',text:'TEST immutable queued original',textstand:'${noteId}',dismissed:[],expectedVersion:0,deviceCapturedAt:new Date().toISOString()});window.TESToriginals=JSON.stringify(await p.readPendingEntries('${scope}'));const fence=await p.captureDeviceReadFence('${scope}',true);if(!fence)throw Error('TEST_FULL_FENCE');window.TESTinitialFence=fence;const source=await(await fetch('/source?generation='+fence.generation)).json();if(source.code!=='COLLECTED'||source.values.some(row=>row.port==='order.u2'||row.port==='customer.u2'))throw Error('TEST_ACTUAL_EMPTY_SOURCE');if((await p.retainDeviceStandResponse('${scope}',false,source,fence)).code!=='DISABLED'||(await p.readDeviceStandResponse('${scope}',true)).code!=='EMPTY')throw Error('TEST_FLAG_OR_EMPTY_STAND');if((await p.retainDeviceStandResponse('${scope}',true,source,fence)).code!=='STORED')throw Error('TEST_EMPTY_FULL_NOT_STORED');const saved=await p.readDeviceStandResponse('${scope}',true);if(saved.code!=='OK'||saved.serverReadAt!==source.sources.at(-1).result.serverReadAt||saved.cacheGeneration!==fence.generation+1)throw Error('TEST_COMPLETION_NOT_SERVER_BOUND');window.TESTbeforeStand=saved;window.TESTbeforeValues=[];for(const row of source.values){const read=await p.readDevicePortResponse('${scope}',true,row);if(read.code!=='OK')throw Error('TEST_EMPTY_LIST_MISSING');window.TESTbeforeValues.push(read.value);}if(JSON.stringify(await p.readPendingEntries('${scope}'))!==window.TESToriginals)throw Error('TEST_FULL_TOUCHED_ORIGINAL');return {emptyComplete:true};}`]);expect(empty.stdout).toContain('"emptyComplete": true');
  const customerId=await customerFixture('TEST Müller snapshot'),order=await intakeOrderFixture('TEST full snapshot',customerId);expect(order.receipt.orderId).toBeTruthy();
  // Controlled native transaction abort, never a fake source or provider reply.
  await cli(['eval',`async()=>{const p=window.TESTcache,fence=await p.captureDeviceReadFence('${scope}',true),source=await(await fetch('/source?generation='+fence.generation)).json();if(source.code!=='COLLECTED'||!source.values.some(row=>row.port==='order.u2'))throw Error('TEST_ACTUAL_POPULATED_SOURCE');window.TESTretrySource=source;window.TESTretryFence=fence;const original=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){const request=Reflect.apply(original,this,args);if(this.name==='deviceReads'&&args[1]?.[2]==='stand.complete')this.transaction.abort();return request;};let result;try{result=await p.retainDeviceStandResponse('${scope}',true,source,fence);}finally{IDBObjectStore.prototype.put=original;}if(result.code!=='SOURCE_INCOMPLETE')throw Error('TEST_ABORT_FALSE_FULL_SUCCESS');const saved=await p.readDeviceStandResponse('${scope}',true);if(JSON.stringify(saved)!==JSON.stringify(window.TESTbeforeStand))throw Error('TEST_ABORT_ADVANCED_STAND');for(const row of window.TESTbeforeValues){const read=await p.readDevicePortResponse('${scope}',true,row);if(read.code!=='OK'||JSON.stringify(read.value)!==JSON.stringify(row))throw Error('TEST_ABORT_PARTIAL_CACHE');}if(JSON.stringify(await p.readPendingEntries('${scope}'))!==window.TESToriginals)throw Error('TEST_ABORT_TOUCHED_ORIGINAL');return true;}`]);
  const committed=await cli(['eval',`async()=>{const p=window.TESTcache,source=window.TESTretrySource;if((await p.retainDeviceStandResponse('${scope}',true,source,window.TESTretryFence)).code!=='STORED')throw Error('TEST_FULL_RETRY');const saved=await p.readDeviceStandResponse('${scope}',true);if(saved.code!=='OK'||saved.cacheGeneration!==window.TESTretryFence.generation+1||saved.serverReadAt!==source.sources.at(-1).result.serverReadAt)throw Error('TEST_RETRY_COMPLETION');for(const row of source.values)if((await p.readDevicePortResponse('${scope}',true,row)).code!=='OK')throw Error('TEST_COMPLETE_ROW_MISSING');if((await p.retainDevicePortResponse('${scope}',true,source.values[0],window.TESTretryFence)).code!=='STALE'||(await p.retainDevicePortResponse('${scope}',true,source.values[0],window.TESTinitialFence)).code!=='STALE')throw Error('TEST_LATE_OLD_GENERATION');const keys=await new Promise((resolve,reject)=>{const open=indexedDB.open('kreile-pending-originals-v1-${scope}',3);open.onsuccess=()=>{const db=open.result,tx=db.transaction('deviceReads','readonly'),read=tx.objectStore('deviceReads').getAllKeys();tx.oncomplete=()=>{db.close();resolve(read.result);};tx.onabort=()=>reject(Error('TEST_CACHE_KEYS'));};});if(keys.length!==source.values.length+1||keys.some(key=>key[0]!=='${login}'||key[1]!==saved.cacheGeneration))throw Error('TEST_OLD_CACHE_BYTES_SURVIVED');const realNow=Date.now;try{Date.now=()=>Date.parse(saved.serverReadAt)+25*60*60*1000;const older=await p.readDeviceStandResponse('${scope}',true);if(older.code!=='OK'||older.serverReadAt!==saved.serverReadAt)throw Error('TEST_DEVICE_CLOCK_REPLACED_SERVER_STAMP');}finally{Date.now=realNow;}if(JSON.stringify(await p.readPendingEntries('${scope}'))!==window.TESToriginals)throw Error('TEST_RETRY_TOUCHED_ORIGINAL');window.TESTafterStand=saved;return {complete:true,originalPreserved:true,oldGenerationRejected:true};}`]);expect(committed.stdout).toContain('"originalPreserved": true');
  // The exact product coordinator now collects each real Action through this
  // TEST transport, coalesces parallel starts, and commits one complete stand.
  calls.length=0;
  await cli(['eval',`async()=>{const p=window.TESTcache,read=async(name,id)=>{const result=await fetch('/port?name='+name+(id?'&id='+encodeURIComponent(id):''));if(!result.ok)throw Error('TEST_REAL_PORT_UNAVAILABLE');return result.json();};const ports={orders:{list:()=>read('orders'),read:id=>read('order',id)},customers:{list:()=>read('customers'),read:id=>read('customer',id)},quotes:{list:()=>read('quotes'),read:id=>read('quote',id)},messages:{read:()=>read('messages')},today:{read:()=>read('today')},currentScope:()=>'${scope}'};const before=await p.readDeviceStandResponse('${scope}',true),results=await Promise.all([p.refreshDeviceStand('${scope}',true,ports),p.refreshDeviceStand('${scope}',true,ports)]);if(results.some(row=>row.code!=='STORED'))throw Error('TEST_ROOT_REFRESH');const after=await p.readDeviceStandResponse('${scope}',true);if(after.code!=='OK'||after.cacheGeneration!==before.cacheGeneration+1||JSON.stringify(await p.readPendingEntries('${scope}'))!==window.TESToriginals)throw Error('TEST_ROOT_COMMIT_OR_ORIGINAL');const failed=await p.refreshDeviceStand('${scope}',true,{...ports,messages:{read:async()=>{throw Error('TEST_CONTROLLED_TRANSPORT_LOSS');}}});if(failed.code!=='SOURCE_INCOMPLETE'||JSON.stringify(await p.readDeviceStandResponse('${scope}',true))!==JSON.stringify(after))throw Error('TEST_PARTIAL_ADVANCED_FULL_STAND');window.TESTafterStand=after;return true;}`]);
  // Both starts share one read pass; the later failed pass still reads the
  // other real source families and must never stamp them as a complete stand.
  expect(calls.filter(name=>name==='orders')).toHaveLength(2);expect(calls.filter(name=>name==='messages')).toHaveLength(1);expect(calls.filter(name=>name==='today')).toHaveLength(2);
  const refreshed=await cli(['eval',`async()=>{
   const p=window.TESTcache, scope='${scope}';
   const target={port:'today.u3',objectId:'today'};
   const before=await p.readDevicePortResponse(scope,true,target);
   const read=async(name,id)=>{
    const response=await fetch('/port?name='+name+(id?'&id='+encodeURIComponent(id):''));
    if(!response.ok)throw Error('TEST_REAL_PORT_UNAVAILABLE');
    return response.json();
   };
   const result=await p.refreshDeviceStand(scope,true,{
    orders:{list:()=>read('orders'),read:id=>read('order',id)},
    customers:{list:()=>read('customers'),read:id=>read('customer',id)},
    quotes:{list:()=>read('quotes'),read:id=>read('quote',id)},
    messages:{read:()=>read('messages')},
    today:{read:p.fetchDeviceToday},currentScope:()=>scope,
   });
   const after=await p.readDevicePortResponse(scope,true,target), stand=await p.readDeviceStandResponse(scope,true);
   if(result.code!=='STORED'||stand.code!=='OK'||stand.cacheGeneration!==window.TESTafterStand.cacheGeneration+1||
    before.code!=='OK'||JSON.stringify(after)!==JSON.stringify(before)||
    JSON.stringify(await p.readPendingEntries(scope))!==window.TESToriginals)throw Error('TEST_304_STAND');
   window.TESTafterStand=stand;
   return {preservedToday:true};
  }`]);
  expect(refreshed.stdout).toContain('"preservedToday": true');
  await cli(['run-code','async(page)=>{await page.context().setOffline(true);}']);
  await cli(['eval',`async()=>{const p=window.TESTcache,before=JSON.stringify(await p.readPendingEntries('${scope}')),realNow=Date.now;try{Date.now=()=>Date.parse(window.TESTafterStand.serverReadAt)+25*60*60*1000;const found=await p.searchDeviceStand('${scope}',true,'Müler');if(found.code!=='OK'||found.checkedAt!==window.TESTafterStand.serverReadAt||!found.hits.some(hit=>hit.type==='CUSTOMER'&&hit.id==='${customerId}'&&hit.matchKind==='phonetic')||JSON.stringify(await p.readPendingEntries('${scope}'))!==before)throw Error('TEST_REAL_OFFLINE_SEARCH_OR_ORIGINAL');}finally{Date.now=realNow;}return true;}`]);
  await cli(['run-code','async(page)=>{await page.context().setOffline(false);}']);
  // Local marker revocation race only; actual server logout has its own test.
  await cli(['eval',`async()=>{const p=window.TESTcache,fence=await p.captureDeviceReadFence('${scope}',true),source=await(await fetch('/source?generation='+fence.generation)).json(),original=IDBCursor.prototype.continue;let removed=false;IDBCursor.prototype.continue=function(...args){if(!removed){removed=true;p.removeCacheScopeMarker();}return Reflect.apply(original,this,args);};let result;try{result=await p.retainDeviceStandResponse('${scope}',true,source,fence);}finally{IDBCursor.prototype.continue=original;}if(!removed||result.code!=='STALE')throw Error('TEST_FULL_REVOCATION_RACE');document.cookie='kreile_offline_cache_scope=${login}; Path=/';const saved=await p.readDeviceStandResponse('${scope}',true);if(JSON.stringify(saved)!==JSON.stringify(window.TESTafterStand)||JSON.stringify(await p.readPendingEntries('${scope}'))!==window.TESToriginals)throw Error('TEST_REVOKE_NOT_ATOMIC');return true;}`]);
  // A real completed source pass, rather than shell warm-up time, permits the
  // local command. This records an intent only; it does not claim SQL execution.
  const captureKey=randomUUID(),racedKey=randomUUID();
  const captureRead=await request(()=>getLiveOrderCardAction({orderId:order.receipt.orderId}));if(captureRead.code!=='OK')throw Error('TEST_CAPTURE_CARD');
  const captureVersion=captureRead.data.card.version;
  await cli(['eval',`async()=>{const p=window.TESTcache,input={orderId:'${order.receipt.orderId}',itemId:'${order.receipt.items[0].id}',expectedVersion:${captureVersion},clientEventId:'${captureKey}',finished:true};if((await p.capturePendingItemFinished('${scope}',true,input)).code!=='QUEUED')throw Error('TEST_REAL_STAND_CAPTURE');const first=(await p.readPendingEntries('${scope}')).find(row=>row.id===input.clientEventId);if(!first||first.kind!=='workshop')throw Error('TEST_REAL_CAPTURE_MISSING');if((await p.capturePendingItemFinished('${scope}',true,input)).code!=='QUEUED'||JSON.stringify((await p.readPendingEntries('${scope}')).find(row=>row.id===input.clientEventId))!==JSON.stringify(first))throw Error('TEST_REAL_CAPTURE_RETRY_CHANGED');const before=JSON.stringify(await p.readPendingEntries('${scope}')),native=IDBDatabase.prototype.transaction;let changed=false;IDBDatabase.prototype.transaction=function(names,...rest){if(!changed&&Array.isArray(names)&&names.includes('originals')&&names.includes('deviceReads')){changed=true;const tx=Reflect.apply(native,this,[['shellMetadata'],'readwrite']),store=tx.objectStore('shellMetadata'),read=store.get('login:${login}');read.onsuccess=()=>store.put({...read.result,cacheGeneration:read.result.cacheGeneration+1},'login:${login}');}return Reflect.apply(native,this,[names,...rest]);};let result;try{result=await p.capturePendingItemFinished('${scope}',true,{...input,clientEventId:'${racedKey}'});}finally{IDBDatabase.prototype.transaction=native;}if(!changed||result.code!=='NETWORK_REQUIRED'||JSON.stringify(await p.readPendingEntries('${scope}'))!==before)throw Error('TEST_GENERATION_RACE_CAPTURED_ORIGINAL');return true;}`]);
  // Controlled native storage failure/eviction boundary, not a server denial.
  await cli(['eval',`async()=>{const p=window.TESTcache,before=JSON.stringify(await p.readPendingEntries('${scope}')),native=IDBDatabase.prototype.transaction;IDBDatabase.prototype.transaction=function(names,...rest){if(Array.isArray(names)&&names.includes('deviceReads'))throw Error('TEST_IDB_READ_UNAVAILABLE');return Reflect.apply(native,this,[names,...rest]);};let failed;try{failed=await p.readDeviceStandResponse('${scope}',true);}finally{IDBDatabase.prototype.transaction=native;}if(failed.code!=='SOURCE_INCOMPLETE'||failed.reason!=='STORAGE_UNAVAILABLE'||JSON.stringify(await p.readPendingEntries('${scope}'))!==before)throw Error('TEST_STORAGE_FAILURE_NOT_EXPLICIT');const db=await new Promise((resolve,reject)=>{const open=indexedDB.open('kreile-pending-originals-v1-${scope}',3);open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});await new Promise((resolve,reject)=>{const tx=db.transaction('shellMetadata','readwrite');tx.objectStore('shellMetadata').delete('login:${login}');tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);});db.close();const missing=await p.readDeviceStandResponse('${scope}',true);if(missing.code!=='EMPTY'||missing.reason!=='NO_SHELL'||JSON.stringify(await p.readPendingEntries('${scope}'))!==before)throw Error('TEST_EVICTED_READ_STATE_NOT_EXPLICIT');return true;}`]);
 }finally{await execute(process.execPath,[process.env.KREILE_PLAYWRIGHT_CLI_JS!,`-s=${session}`,'close'],{timeout:30000}).catch(()=>{});await new Promise<void>(resolve=>server.close(()=>resolve()));}
},120000);
