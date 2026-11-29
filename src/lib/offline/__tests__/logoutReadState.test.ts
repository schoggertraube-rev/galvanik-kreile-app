import {afterEach,expect,it,vi} from 'vitest';
const ports=vi.hoisted(()=>({revoke:vi.fn(),read:vi.fn(),revokeUnmarked:vi.fn()}));
vi.mock('../pendingStore',()=>({revokePendingShells:ports.revoke,readPendingEntries:ports.read,revokeUnmarkedPendingDeviceReads:ports.revokeUnmarked}));
import {clearLoggedOutReadState,privateReadCachePrefix} from '../logoutReadState';
import {clearPrivateReadStateBeforeLogin} from '../privateReadCache';
afterEach(()=>{sessionStorage.clear();vi.unstubAllGlobals();vi.clearAllMocks();});
it('removes only this actor reading caches and leaves originals and public/foreign caches untouched',async()=>{
 const scope='a'.repeat(64),remove=vi.fn(async()=>true);
 ports.revoke.mockResolvedValue({loginScopes:['TEST-login'],quarantined:0});
 ports.read.mockResolvedValue([{id:'TEST-original',actor:'TEST-original-actor'}]);
 vi.stubGlobal('caches',{keys:async()=>[privateReadCachePrefix(scope)+'1','kreile-private-'+ 'b'.repeat(64)+'-1','kreile-static-assets-v1'],delete:remove});
 expect(await clearLoggedOutReadState(scope)).toEqual({cacheCleared:true,pendingCount:1});
 expect(remove).toHaveBeenCalledExactlyOnceWith(privateReadCachePrefix(scope)+'1');
 expect(ports.read).toHaveBeenCalledExactlyOnceWith(scope);
});
it('reports local failure instead of blocking logout or inventing an empty queue',async()=>{
 ports.revoke.mockRejectedValue(Error('TEST-IDB'));
 ports.read.mockRejectedValue(Error('TEST-read'));
 vi.stubGlobal('caches',{keys:async()=>{throw Error('TEST-cache');}});
 expect(await clearLoggedOutReadState('a'.repeat(64))).toEqual({cacheCleared:false,pendingCount:null});
});
it('limits a delayed inactivity cleanup to the expired login even for the same person',async()=>{
 const scope='a'.repeat(64),oldLogin='b'.repeat(64),newLogin='c'.repeat(64);
 const oldCache=privateReadCachePrefix(scope,oldLogin)+'1',newCache=privateReadCachePrefix(scope,newLogin)+'1';
 const remove=vi.fn(async()=>true);
 const oldShipment=`karte:versand-vorgang:${scope}:${oldLogin}:TEST-Auftrag`;
 const newShipment=`karte:versand-vorgang:${scope}:${newLogin}:TEST-Auftrag`;
 sessionStorage.setItem(oldShipment,'TEST alter Vorgang');
 sessionStorage.setItem(newShipment,'TEST aktueller Vorgang');
 ports.revoke.mockResolvedValue({loginScopes:[oldLogin],quarantined:0});
 ports.read.mockResolvedValue([{id:'TEST-original'}]);
 vi.stubGlobal('caches',{keys:async()=>[oldCache,newCache],delete:remove});
 expect(await clearLoggedOutReadState(scope,oldLogin)).toEqual({cacheCleared:true,pendingCount:1});
 expect(ports.revoke).toHaveBeenCalledExactlyOnceWith(scope,false,oldLogin);
 expect(remove).toHaveBeenCalledExactlyOnceWith(oldCache);
 expect(sessionStorage.getItem(oldShipment)).toBeNull();
 expect(sessionStorage.getItem(newShipment)).toBe('TEST aktueller Vorgang');
});

it('entfernt vor der Anmeldung alle Versandvorgänge und bewahrt fremde Einträge',async()=>{
 const previous=`karte:versand-vorgang:${'a'.repeat(64)}:${'b'.repeat(64)}:TEST-Auftrag`;
 const legacy='karte:versand-vorgang:TEST-Alt';
 sessionStorage.setItem(previous,'TEST Vorgang');
 sessionStorage.setItem(legacy,'TEST Altstand');
 sessionStorage.setItem('karte:duplicate:TEST-Auftrag','TEST anderer Eintrag');
 ports.revokeUnmarked.mockResolvedValue(undefined);

 expect(await clearPrivateReadStateBeforeLogin()).toEqual({code:'CLEARED'});
 expect(sessionStorage.getItem(previous)).toBeNull();
 expect(sessionStorage.getItem(legacy)).toBeNull();
 expect(sessionStorage.getItem('karte:duplicate:TEST-Auftrag')).toBe('TEST anderer Eintrag');
});
