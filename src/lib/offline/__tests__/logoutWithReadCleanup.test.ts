import {afterEach,expect,it,vi} from 'vitest';
const ports=vi.hoisted(()=>({logout:vi.fn(),cleanup:vi.fn(),sync:vi.fn()}));
vi.mock('../syncOriginals',()=>({syncOriginals:ports.sync}));
vi.mock('@/app/actions/auth',()=>({logout:ports.logout}));
vi.mock('../logoutReadState',()=>({clearLoggedOutReadState:ports.cleanup}));
import {logoutWithReadCleanup,PENDING_QUOTE_CONVERSION_KEY,PENDING_QUOTE_KEY,readLogoutNotice} from '../logoutWithReadCleanup';
import {CACHE_SCOPE_COOKIE,readCacheScopeMarker} from '../cacheScopeMarker';
import {installServerReachability} from '../serverReachability';
import {LOGOUT_RESPONSE_TIMEOUT_MS} from '@/lib/auth/sessionInactivity';
function setLoginScope(scope:string){document.cookie=`${CACHE_SCOPE_COOKIE}=${scope}; Path=/`;}
afterEach(()=>{
 vi.clearAllMocks();vi.useRealTimers();
 sessionStorage.removeItem(PENDING_QUOTE_KEY);
 sessionStorage.removeItem(PENDING_QUOTE_CONVERSION_KEY);
 delete document.documentElement.dataset.offlineScope;
 delete document.documentElement.dataset.offlineLoginScope;
 for(const cookie of document.cookie.split(';')){
  const name=cookie.trim().split('=')[0];
  if(name.startsWith('kreile_offline_'))document.cookie=`${name}=; Path=/; Max-Age=0`;
 }
});
it('ends the actual session before local cleanup and publishes the exact queue notice',async()=>{
 const scope='a'.repeat(64);document.documentElement.dataset.offlineScope=scope;
 const loginScope='b'.repeat(64);document.documentElement.dataset.offlineLoginScope=loginScope;setLoginScope(loginScope);
 ports.logout.mockResolvedValue({ok:true,remoteSignOut:'success'});
 ports.cleanup.mockImplementation(async()=>{expect(ports.logout).toHaveBeenCalledOnce();expect(document.documentElement.dataset.authStatus).toBe('unauthenticated');return {cacheCleared:true,pendingCount:2};});
 await logoutWithReadCleanup();
 expect(ports.logout).toHaveBeenCalledExactlyOnceWith({sessionScope:loginScope,manual:true});
 expect(readCacheScopeMarker()).toBeNull();
 expect(ports.cleanup).toHaveBeenCalledWith(scope,loginScope);
 expect(readLogoutNotice()).toBe('2 Aktionen warten auf Netz - sie gehen raus, sobald du wieder angemeldet und online bist');
});
it('flushes delayed originals under the current session before logout, without keepalive',async()=>{
 const scope='b'.repeat(64);document.documentElement.dataset.offlineScope=scope;
 document.documentElement.dataset.offlineLoginScope='c'.repeat(64);
 ports.sync.mockImplementation(async(partition,current,options)=>{expect(partition).toBe(scope);expect(current()).toBe(scope);expect(options).toEqual({flushDelayed:true,workshopOnly:true});expect(ports.logout).not.toHaveBeenCalled();});
 ports.logout.mockResolvedValue({ok:true});ports.cleanup.mockResolvedValue({cacheCleared:true,pendingCount:0});
 await logoutWithReadCleanup();expect(ports.sync).toHaveBeenCalledOnce();expect(ports.logout).toHaveBeenCalledOnce();
});
it('fences the expired session immediately and keeps the original queue for the next valid login',async()=>{
 const scope='d'.repeat(64);
 const state=document.documentElement.dataset;
 state.authStatus='authenticated';state.offlineScope=scope;state.offlineLoginScope='e'.repeat(64);
 setLoginScope('e'.repeat(64));
 ports.logout.mockImplementation(async()=>{
  expect(state.authStatus).toBe('error');
  expect(state.offlineScope).toBeUndefined();
  expect(state.offlineLoginScope).toBeUndefined();
  expect(readCacheScopeMarker()).toBeNull();
  return {ok:true};
 });
 ports.cleanup.mockResolvedValue({cacheCleared:true,pendingCount:2});
 const sessionScope='e'.repeat(64);
 await logoutWithReadCleanup('inactivity',sessionScope);
 expect(ports.sync).not.toHaveBeenCalled();
 expect(ports.logout).toHaveBeenCalledExactlyOnceWith({sessionScope});
 expect(ports.cleanup).toHaveBeenCalledWith(scope,sessionScope);
 expect(state.authStatus).toBe('unauthenticated');
 expect(readLogoutNotice()).toContain('sobald du wieder angemeldet und online bist');
});
it('reopens the same confirmed read partition without clearing its pending originals',async()=>{
 const state=document.documentElement.dataset;
 const scope='a'.repeat(64),sessionScope='b'.repeat(64);
 state.authStatus='authenticated';state.offlineScope=scope;state.offlineLoginScope=sessionScope;
 setLoginScope(sessionScope);
 ports.logout.mockImplementationOnce(async()=>{
  expect(state.authStatus).toBe('error');
  expect(state.offlineScope).toBeUndefined();
  expect(readCacheScopeMarker()).toBeNull();
  return {ok:false,code:'ACTIVE',inactivity:{minutes:2,lastSeen:50000,expiresAt:170000,sessionScope}};
 });
 expect(await logoutWithReadCleanup('inactivity',sessionScope)).toMatchObject({ok:false,code:'ACTIVE'});
 expect(state.authStatus).toBe('authenticated');
 expect(state.offlineScope).toBe(scope);
 expect(state.offlineLoginScope).toBe(sessionScope);
 expect(readCacheScopeMarker()).toBe(sessionScope);
 expect(ports.cleanup).not.toHaveBeenCalled();
 expect(ports.sync).not.toHaveBeenCalled();
});

it('ignores the old expiry response after the browser switches login',async()=>{
 const state=document.documentElement.dataset;
 const scope='a'.repeat(64),previous='b'.repeat(64),current='c'.repeat(64);
 state.authStatus='authenticated';state.offlineScope=scope;state.offlineLoginScope=previous;
 setLoginScope(previous);
 ports.logout.mockImplementationOnce(async()=>{
  setLoginScope(current);
  state.authStatus='authenticated';state.offlineScope=scope;state.offlineLoginScope=current;
  return {ok:true,remoteSignOut:'success'};
 });
 expect(await logoutWithReadCleanup('inactivity',previous)).toEqual({ok:false,code:'SESSION_CHANGED'});
 expect(ports.cleanup).not.toHaveBeenCalled();
 expect(state.authStatus).toBe('authenticated');
 expect(state.offlineLoginScope).toBe(current);
 expect(readCacheScopeMarker()).toBe(current);
});
it('leaves a newer login alone when the old ACTIVE response arrives late',async()=>{
 const state=document.documentElement.dataset;
 const scope='a'.repeat(64),sessionScope='b'.repeat(64),newLogin='c'.repeat(64);
 state.authStatus='authenticated';state.offlineScope=scope;state.offlineLoginScope=sessionScope;
 setLoginScope(sessionScope);
 ports.logout.mockImplementationOnce(async()=>{
  expect(readCacheScopeMarker()).toBeNull();
  setLoginScope(newLogin);
  return {ok:false,code:'ACTIVE',inactivity:{minutes:2,lastSeen:50000,expiresAt:170000,sessionScope}};
 });
 expect(await logoutWithReadCleanup('inactivity',sessionScope)).toEqual({ok:false,code:'SESSION_CHANGED'});
 expect(readCacheScopeMarker()).toBe(newLogin);
 expect(state.offlineLoginScope).toBeUndefined();
 expect(ports.cleanup).not.toHaveBeenCalled();
});
it.each([45_000,null])('uses the actual gateway failure fact with a cached remainder of %s',async remainingMs=>{
 const state=document.documentElement.dataset,scope='a'.repeat(64),sessionScope='b'.repeat(64);
 state.authStatus='authenticated';state.offlineScope=scope;state.offlineLoginScope=sessionScope;
 setLoginScope(sessionScope);
 if(remainingMs===null)ports.cleanup.mockResolvedValueOnce({cacheCleared:true,pendingCount:0});
 const fetch=vi.spyOn(window,'fetch').mockResolvedValue(new Response(null,{status:503}));
 const stop=installServerReachability();
 const offlineTime=vi.fn(async()=>remainingMs);
 const gateway=new Error('TEST gateway');
 ports.logout.mockImplementationOnce(async()=>{await window.fetch('/start',{method:'POST'});throw gateway;});
 try{
  const pending=logoutWithReadCleanup('inactivity',sessionScope,{signal:new AbortController().signal,readOfflineTime:offlineTime});
  if(remainingMs!==null){
   await expect(pending).resolves.toEqual({ok:false,code:'OFFLINE_ACTIVE',remainingMs});
   expect(state.offlineLoginScope).toBe(sessionScope);
   expect(readCacheScopeMarker()).toBe(sessionScope);
   expect(ports.cleanup).not.toHaveBeenCalled();
  }else{
   await expect(pending).rejects.toBe(gateway);
   expect(readCacheScopeMarker()).toBeNull();
   expect(ports.cleanup).toHaveBeenCalledExactlyOnceWith(scope,sessionScope);
  }
  expect(offlineTime).toHaveBeenCalledOnce();
 }finally{stop();fetch.mockRestore();}
});
it('does not reopen an expired login when the response comes after the local deadline',async()=>{
 const state=document.documentElement.dataset,scope='a'.repeat(64),sessionScope='b'.repeat(64);
 state.authStatus='authenticated';state.offlineScope=scope;state.offlineLoginScope=sessionScope;
 setLoginScope(sessionScope);
 const deadline=new AbortController();
 let confirm:(value:unknown)=>void=()=>{};
 ports.logout.mockReturnValueOnce(new Promise(resolve=>{confirm=resolve;}));
 const pending=logoutWithReadCleanup('inactivity',sessionScope,{signal:deadline.signal});
 deadline.abort();
 confirm({ok:false,code:'ACTIVE',inactivity:{minutes:2,lastSeen:50000,expiresAt:170000,sessionScope}});
 await expect(pending).resolves.toEqual({ok:false,code:'UNCONFIRMED'});
 expect(readCacheScopeMarker()).toBeNull();
 expect(ports.cleanup).not.toHaveBeenCalled();
});
it('a failed flush retains the pending notice and still allows logout',async()=>{
 document.documentElement.dataset.offlineScope='c'.repeat(64);ports.sync.mockRejectedValue(Error('TEST_NETWORK_LOST'));
 document.documentElement.dataset.offlineLoginScope='b'.repeat(64);
 ports.logout.mockResolvedValue({ok:true});ports.cleanup.mockResolvedValue({cacheCleared:true,pendingCount:1});
 await logoutWithReadCleanup();expect(ports.logout).toHaveBeenCalledOnce();expect(readLogoutNotice()).toBe('1 Aktionen warten auf Netz - sie gehen raus, sobald du wieder angemeldet und online bist');
});
it('a blocked local store cannot hold the logged-out user indefinitely',async()=>{
 vi.useFakeTimers();ports.logout.mockResolvedValue({ok:true});ports.cleanup.mockReturnValue(new Promise(()=>{}));
 document.documentElement.dataset.offlineLoginScope='b'.repeat(64);
 const logout=logoutWithReadCleanup();await vi.advanceTimersByTimeAsync(1500);await logout;
 expect(readLogoutNotice()).toBe('Du bist abgemeldet. Die gespeicherten Daten auf diesem Gerät werden beim nächsten Start gelöscht.');
});
it('retains authenticated reads and quote markers until a manual logout is confirmed',async()=>{
 const state=document.documentElement.dataset;
 const scope='a'.repeat(64),loginScope='b'.repeat(64);
 state.authStatus='authenticated';state.offlineScope=scope;state.offlineLoginScope=loginScope;
 setLoginScope(loginScope);
 sessionStorage.setItem(PENDING_QUOTE_KEY,'TEST quote');
 sessionStorage.setItem(PENDING_QUOTE_CONVERSION_KEY,'TEST conversion');
 ports.logout.mockRejectedValueOnce(new TypeError('TEST lost logout response'));
 await expect(logoutWithReadCleanup()).resolves.toEqual({ok:false,code:'UNCONFIRMED'});
 expect(ports.cleanup).not.toHaveBeenCalled();
 expect(state.authStatus).toBe('authenticated');
 expect(state.offlineScope).toBe(scope);
 expect(readCacheScopeMarker()).toBe(loginScope);
 expect(sessionStorage.getItem(PENDING_QUOTE_KEY)).toBe('TEST quote');
 expect(sessionStorage.getItem(PENDING_QUOTE_CONVERSION_KEY)).toBe('TEST conversion');
 expect(readLogoutNotice()).toBe('');
 ports.logout.mockResolvedValueOnce({ok:true,remoteSignOut:'success'});
 ports.cleanup.mockResolvedValueOnce({cacheCleared:true,pendingCount:0});
 await expect(logoutWithReadCleanup()).resolves.toMatchObject({ok:true});
 expect(ports.cleanup).toHaveBeenCalledExactlyOnceWith(scope,loginScope);
 expect(sessionStorage.getItem(PENDING_QUOTE_KEY)).toBeNull();
 expect(sessionStorage.getItem(PENDING_QUOTE_CONVERSION_KEY)).toBeNull();
});
it.each(['timeout','empty'] as const)('keeps manual logout state for a %s response',async scenario=>{
 vi.useFakeTimers();
 const state=document.documentElement.dataset,scope='a'.repeat(64),loginScope='b'.repeat(64);
 state.authStatus='authenticated';state.offlineScope=scope;state.offlineLoginScope=loginScope;
 setLoginScope(loginScope);
 sessionStorage.setItem(PENDING_QUOTE_KEY,'TEST quote');
 sessionStorage.setItem(PENDING_QUOTE_CONVERSION_KEY,'TEST conversion');
 ports.sync.mockResolvedValue(undefined);
 let acknowledgeLate:(value:{ok:true;remoteSignOut:'success'})=>void=()=>{};
 if(scenario==='timeout')ports.logout.mockReturnValueOnce(new Promise(resolve=>{acknowledgeLate=resolve;}));
 else ports.logout.mockResolvedValueOnce(undefined);
 const result=logoutWithReadCleanup();
 await vi.advanceTimersByTimeAsync(LOGOUT_RESPONSE_TIMEOUT_MS);
 await expect(result).resolves.toEqual({ok:false,code:'UNCONFIRMED'});
 if(scenario==='timeout'){
  acknowledgeLate({ok:true,remoteSignOut:'success'});
  await vi.advanceTimersByTimeAsync(0);
 }
 expect(ports.cleanup).not.toHaveBeenCalled();
 expect(state).toMatchObject({authStatus:'authenticated',offlineScope:scope,offlineLoginScope:loginScope});
 expect(readCacheScopeMarker()).toBe(loginScope);
 expect(sessionStorage.getItem(PENDING_QUOTE_KEY)).toBe('TEST quote');
 expect(sessionStorage.getItem(PENDING_QUOTE_CONVERSION_KEY)).toBe('TEST conversion');
 ports.logout.mockResolvedValueOnce({ok:true,remoteSignOut:'success'});
 ports.cleanup.mockResolvedValueOnce({cacheCleared:true,pendingCount:0});
 await expect(logoutWithReadCleanup()).resolves.toMatchObject({ok:true});
 expect(ports.cleanup).toHaveBeenCalledExactlyOnceWith(scope,loginScope);
});

it('keeps the current login if sending delayed originals takes longer than the logout deadline',async()=>{
 vi.useFakeTimers();
 const scope='c'.repeat(64);
 document.documentElement.dataset.offlineScope=scope;
 document.documentElement.dataset.offlineLoginScope='b'.repeat(64);
 let finishFlush:()=>void=()=>{};
 ports.sync.mockReturnValueOnce(new Promise<void>(resolve=>{finishFlush=resolve;}));
 const result=logoutWithReadCleanup();
 await vi.advanceTimersByTimeAsync(LOGOUT_RESPONSE_TIMEOUT_MS);
 await expect(result).resolves.toEqual({ok:false,code:'UNCONFIRMED'});
 finishFlush();
 await vi.advanceTimersByTimeAsync(0);
 expect(ports.logout).not.toHaveBeenCalled();
 expect(ports.cleanup).not.toHaveBeenCalled();
 expect(document.documentElement.dataset.offlineScope).toBe(scope);
});

it.each([true,false])('keeps the newer login when an older manual logout response arrives (old marker: %s)',async hasOldMarker=>{
 const state=document.documentElement.dataset;
 const oldLogin='a'.repeat(64),newLogin='b'.repeat(64);
 state.offlineLoginScope=oldLogin;
 if(hasOldMarker)setLoginScope(oldLogin);
 ports.logout.mockImplementationOnce(async()=>{
  setLoginScope(newLogin);
  state.authStatus='authenticated';
  state.offlineLoginScope=newLogin;
  sessionStorage.setItem(PENDING_QUOTE_KEY,'TEST newer quote');
  return {ok:true,remoteSignOut:'success'};
 });
 expect(await logoutWithReadCleanup()).toEqual({ok:false,code:'UNCONFIRMED'});
 expect(ports.cleanup).not.toHaveBeenCalled();
 expect(readCacheScopeMarker()).toBe(newLogin);
 expect(sessionStorage.getItem(PENDING_QUOTE_KEY)).toBe('TEST newer quote');
});

it('uses the displayed login when another tab has already signed in',async()=>{
 const oldLogin='a'.repeat(64),newLogin='b'.repeat(64);
 document.documentElement.dataset.offlineLoginScope=oldLogin;
 setLoginScope(newLogin);
 ports.logout.mockResolvedValueOnce({ok:false,code:'SESSION_CHANGED'});
 expect(await logoutWithReadCleanup()).toEqual({ok:false,code:'UNCONFIRMED'});
 expect(ports.logout).toHaveBeenCalledExactlyOnceWith({sessionScope:oldLogin,manual:true});
 expect(ports.cleanup).not.toHaveBeenCalled();
 expect(readCacheScopeMarker()).toBe(newLogin);
});

it('bricht ohne Anmeldebezug des Tabs ab, auch wenn ein anderer Tab angemeldet ist',async()=>{
 const otherLogin='b'.repeat(64);
 document.documentElement.dataset.offlineScope='a'.repeat(64);
 setLoginScope(otherLogin);
 expect(await logoutWithReadCleanup()).toEqual({ok:false,code:'UNCONFIRMED'});
 expect(ports.logout).not.toHaveBeenCalled();
 expect(ports.sync).not.toHaveBeenCalled();
 expect(ports.cleanup).not.toHaveBeenCalled();
 expect(readCacheScopeMarker()).toBe(otherLogin);
});

it('sperrt bei gleichzeitiger Anmeldung nur den alten Lesemarker',async()=>{
 const state=document.documentElement.dataset;
 const scope='a'.repeat(64),oldLogin='b'.repeat(64),newLogin='c'.repeat(64);
 state.offlineScope=scope;
 state.offlineLoginScope=oldLogin;
 setLoginScope(oldLogin);
 ports.logout.mockResolvedValueOnce({ok:true,remoteSignOut:'success'});
 ports.cleanup.mockResolvedValueOnce({cacheCleared:true,pendingCount:0});
 const writeCookie=Object.getOwnPropertyDescriptor(Document.prototype,'cookie')?.set;
 if(!writeCookie)throw Error('TEST_COOKIE_SETTER_MISSING');
 const cookie=vi.spyOn(document,'cookie','set').mockImplementation(value=>{
  writeCookie.call(document,`${CACHE_SCOPE_COOKIE}=${newLogin}; Path=/`);
  writeCookie.call(document,value);
 });
 try{
  expect(await logoutWithReadCleanup()).toMatchObject({ok:true});
  expect(document.cookie).toContain(`kreile_offline_pause_${oldLogin}=ended`);
  expect(readCacheScopeMarker()).toBe(newLogin);
  expect(ports.cleanup).toHaveBeenCalledExactlyOnceWith(scope,oldLogin);
 }finally{cookie.mockRestore();}
});
