// @vitest-environment node
import {it,expect,vi} from 'vitest';
const tenant=vi.hoisted(()=>'TEST-ablauf-'+globalThis.crypto.randomUUID());
vi.mock('@/lib/tenant',()=>({KREILE_TENANT_SLUG:tenant}));
import {full,withSession,createFixture,sql} from '../../../e2e/ablauf/replayHarness';
import {getAuthBootstrapState} from '@/lib/server/authBootstrap';
import {recordAppSessionActivity} from '@/app/actions/auth.actions';
import {logout} from '@/app/actions/auth';
import {readAppSession,setAppSession} from '@/lib/server/appSession';
import {cookies} from 'next/headers';
import {CACHE_SCOPE_COOKIE} from '@/lib/offline/cacheScopeMarker';
import {resolveAuthorization} from '@/lib/server/authorization';

it('resolves the existing offline flag beside real rights and projects only its boolean',async()=>{
 const [original]=await sql`SELECT enabled,roles_allowed FROM public.feature_flags WHERE id='offline_24h'`;
 if(!original)throw Error('TEST_EXISTING_FLAG_REQUIRED');
 try{await withSession(full,async()=>{
  await sql`UPDATE public.feature_flags SET enabled=false,roles_allowed=ARRAY[]::text[] WHERE id='offline_24h'`;
  const before=await resolveAuthorization();if(!before.ok)throw Error('TEST_AUTH');
  expect(before.data.offline24h).toBe(false);
  await sql`UPDATE public.feature_flags SET enabled=true WHERE id='offline_24h'`;
  const enabled=await resolveAuthorization();if(!enabled.ok)throw Error('TEST_AUTH');
  expect(enabled.data.offline24h).toBe(true);expect(enabled.data.permissions).toEqual(before.data.permissions);
  expect(await getAuthBootstrapState()).toMatchObject({status:'authenticated',user:{offline24h:true}});
  await sql`UPDATE public.feature_flags SET roles_allowed=ARRAY[${enabled.data.role}]::text[] WHERE id='offline_24h'`;
  expect(await resolveAuthorization()).toMatchObject({ok:true,data:{offline24h:true}});
  await sql`UPDATE public.feature_flags SET roles_allowed=ARRAY['TEST-other-role']::text[] WHERE id='offline_24h'`;
  expect(await getAuthBootstrapState()).toMatchObject({status:'authenticated',user:{offline24h:false}});
 });}finally{await sql`UPDATE public.feature_flags SET enabled=${original.enabled},roles_allowed=${original.roles_allowed} WHERE id='offline_24h'`;}
 expect(await sql`SELECT enabled,roles_allowed FROM public.feature_flags WHERE id='offline_24h'`).toEqual([original]);
});

it('ends only the requesting login even when its logout response arrives after the next login',async()=>{
 await withSession(full,async()=>{
  const session=await readAppSession();expect(session.ok).toBe(true);if(!session.ok)throw Error('TEST_SESSION');
  await setAppSession(session.session);
  const bootstrap=await getAuthBootstrapState();if(bootstrap.status!=='authenticated')throw Error('TEST_AUTH');
  const originalScope=bootstrap.user.offlineLoginScope;if(!originalScope)throw Error('TEST_LOGIN_SCOPE');
  const jar=await cookies();
  const beforeLogout=new Map(jar.getAll().map(({name,value})=>[name,value]));
  expect(jar.get(CACHE_SCOPE_COOKIE)?.value).toBe(originalScope);
  expect((await logout({manual:true,sessionScope:originalScope})).ok).toBe(true);
  expect(await readAppSession()).toEqual({ok:false,reason:'NO_COOKIE'});
  const changedCookies=jar.getAll().filter(({name,value})=>beforeLogout.get(name)!==value);
  const removedCookies=[...beforeLogout.keys()].filter(name=>!jar.get(name));
  expect([...changedCookies.map(({name})=>name),...removedCookies]
   .every(name=>name.endsWith(originalScope))).toBe(true);
  expect(jar.get(CACHE_SCOPE_COOKIE)?.value).toBe(originalScope);
  jar.set(CACHE_SCOPE_COOKIE,'a'.repeat(64));
  expect(await getAuthBootstrapState()).toEqual({status:'unauthenticated'});

  // Apply the delayed response after the next login has installed its reading marker.
  await setAppSession({...session.session,issuedAt:session.session.issuedAt+1});
  const newer=await getAuthBootstrapState();if(newer.status!=='authenticated')throw Error('TEST_NEW_AUTH');
  expect(newer.user.offlineLoginScope).not.toBe(originalScope);
  for(const {name,value} of changedCookies)jar.set(name,value);
  for(const name of removedCookies)jar.delete(name);
  expect(await logout({manual:true,sessionScope:originalScope})).toEqual({ok:false,code:'SESSION_CHANGED'});
  expect(jar.get(CACHE_SCOPE_COOKIE)?.value).toBe(newer.user.offlineLoginScope);
  expect(await getAuthBootstrapState()).toMatchObject({status:'authenticated',user:{offlineLoginScope:newer.user.offlineLoginScope}});
 });
});

it('projects a non-authoritative cache scope from the real validated credential while keeping the original queue bound to its actor',async()=>{
 const first=await withSession(full,async()=>{
  const a=await getAuthBootstrapState(),b=await getAuthBootstrapState();
  if(a.status!=='authenticated'||b.status!=='authenticated'||!a.user.inactivity||!b.user.inactivity)throw Error('TEST_REAL_AUTH');
  expect(Number.isSafeInteger(a.user.inactivity.serverAt)).toBe(true);
  expect(b.user.inactivity.serverAt).toBeGreaterThanOrEqual(a.user.inactivity.serverAt!);
  expect(a).toEqual({...b,user:{...b.user,inactivity:{...b.user.inactivity,serverAt:a.user.inactivity.serverAt}}});
  return a;
 });
 expect(first.status).toBe('authenticated');if(first.status!=='authenticated')throw Error('TEST_REAL_AUTH');
 expect(first.user.offlineScope).toMatch(/^[0-9a-f]{64}$/);
 expect(first.user.offlineLoginScope).toMatch(/^[0-9a-f]{64}$/);
 expect(first.user.offlineLoginScope).not.toBe(first.user.offlineScope);
 // The harness issues another actual signed fixture credential, not an auth mock.
 await new Promise(resolve=>setTimeout(resolve,3));
 const renewed=await withSession(full,()=>getAuthBootstrapState());
 if(renewed.status!=='authenticated')throw Error('TEST_REAL_REAUTH');
 expect(renewed.user.offlineScope).toBe(first.user.offlineScope);
 expect(renewed.user.offlineLoginScope).not.toBe(first.user.offlineLoginScope);
 expect(renewed.user.permissions).toEqual(first.user.permissions);
 const other=await createFixture(['auftraege'],'werkstatt');
 const switched=await withSession(other,()=>getAuthBootstrapState());
 if(switched.status!=='authenticated')throw Error('TEST_OTHER_AUTH');
 expect(switched.user.offlineScope).not.toBe(first.user.offlineScope);
 expect(switched.user.offlineLoginScope).not.toBe(first.user.offlineLoginScope);
 expect(JSON.stringify([first,renewed,switched])).not.toContain(full.actorId);
 expect(JSON.stringify([first,renewed,switched])).not.toContain('TEST-ein34-local-only');
});

it('uses the confirmed server timestamp for both the activity cookie and its reply',async()=>{
 const actor=await createFixture(['auftraege']);
 const issuedAt=actor.actorIssuedAt-61_000;
 await sql`UPDATE public.app_users SET updated_at=${new Date(issuedAt-1000).toISOString()}::timestamptz
  WHERE tenant_id=${tenant} AND id=${actor.actorId}::uuid`;
 await withSession({...actor,actorIssuedAt:issuedAt},async()=>{
  const before=await getAuthBootstrapState();
  if(before.status!=='authenticated'||!before.user.offlineLoginScope)throw Error('TEST_ACTIVE_LOGIN_REQUIRED');
  expect(before.user.inactivity?.lastSeen).toBe(issuedAt);

  const activity=await recordAppSessionActivity(before.user.offlineLoginScope);
  if(activity.code!=='OK')throw Error('TEST_ACTIVITY_'+activity.code);
  const stored=await readAppSession();
  if(!stored.ok||stored.session.lastSeen===undefined)throw Error('TEST_SIGNED_ACTIVITY_REQUIRED');
  expect(stored.session.lastSeen).toBeGreaterThan(issuedAt);
  expect(activity.inactivity).toMatchObject({serverAt:stored.session.lastSeen,lastSeen:stored.session.lastSeen});
 });
});
