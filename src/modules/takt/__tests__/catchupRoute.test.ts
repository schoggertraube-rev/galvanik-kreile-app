// @vitest-environment node
import {beforeEach, expect, it, vi} from 'vitest';

const scheduled = vi.hoisted(() => ({callbacks: [] as (() => Promise<unknown>)[]}));
const catchup = vi.hoisted(() => vi.fn());
const home = vi.hoisted(() => vi.fn());
const revision = vi.hoisted(() => vi.fn());
const authorization = vi.hoisted(() => vi.fn());
vi.mock('next/server', () => ({after: (callback: () => Promise<unknown>) => scheduled.callbacks.push(callback)}));
vi.mock('../server-public', () => ({holeTaktNach: catchup}));
vi.mock('@/app/actions/orders.actions', () => ({readTodayHomeRevision: revision, readTodayHomePart: vi.fn()}));
vi.mock('@/lib/server/authBootstrap', () => ({readCacheLoginScope: vi.fn(async () => 'test-scope')}));
vi.mock('@/lib/server/authorization', () => ({
  resolveAuthorization: authorization,
  hasAnyAuthorizationArea: vi.fn(() => true),
}));
vi.mock('@/lib/server/officeHomeRead', () => ({loadOfficeHome: home}));
vi.mock('@/db/readBudget', () => ({
  withPageReadBudget: (work: () => Promise<unknown>) => work(),
  outsidePageReadBudget: (work: () => Promise<unknown>) => work(),
}));
import {GET} from '@/app/api/heute/modell/handler';

beforeEach(() => {
  scheduled.callbacks = [];
  catchup.mockReset();
  home.mockReset();
  revision.mockReset();
  authorization.mockReset().mockResolvedValue({ok: true, data: {tenantId: 'test-tenant'}});
  home.mockResolvedValue({dashboard: {code: 'OK'}, modelRead: {revision: 'a'.repeat(64)}});
  catchup.mockResolvedValue(true);
});

it.each([['AUTHORIZATION_UNAVAILABLE',503],['NO_SESSION',401],['INVALID_SESSION',401]])(
  'reports %s without reading a private dashboard', async(reason,status)=>{
    authorization.mockResolvedValue({ok:false,reason});
    const response=await GET(new Request('https://example.test/api/heute/modell?nur=veraltet'));
    expect(response.status).toBe(status);
    expect(home).not.toHaveBeenCalled();
    expect(catchup).not.toHaveBeenCalled();
  },
);

it('antwortet vor dem Nachholen mit unverändertem Modell und ETag', async () => {
  const response = await GET(new Request('https://example.test/api/heute/modell?nur=veraltet'));
  expect(response.status).toBe(200);
  expect(response.headers.get('ETag')).toBe(`"${'a'.repeat(64)}"`);
  expect((await response.json()).code).toBe('OK');
  expect(scheduled.callbacks).toHaveLength(1);
  expect(catchup).not.toHaveBeenCalled();
  await scheduled.callbacks[0]();
  expect(catchup).toHaveBeenCalledOnce();
  expect(catchup).toHaveBeenCalledWith('test-tenant');
});

it('verändert die Leseantwort auch bei fehlgeschlagenem Nachholen nicht', async () => {
  catchup.mockRejectedValueOnce(Error('TEST_CATCHUP_FAILED'));
  const response = await GET(new Request('https://example.test/api/heute/modell?nur=veraltet'));
  expect(response.status).toBe(200);
  expect((await response.json()).code).toBe('OK');
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try { await scheduled.callbacks[0](); }
  finally { error.mockRestore(); }
  expect(catchup).toHaveBeenCalledOnce();
});

it.each([true,false])('gibt 304 unverändert zurück und holt nur bei offenem Modell nach (%s)', async needsRebuild => {
  const etag = '"' + 'a'.repeat(64) + '"';
  revision.mockResolvedValue({revision:'a'.repeat(64),revisions:{},needsRebuild});
  const response = await GET(new Request('https://example.test/api/heute/modell?nur=veraltet',{
    headers:{'If-None-Match':etag,'X-Kreile-Login-Scope':'test-scope'},
  }));
  expect(response.status).toBe(304);
  expect(response.headers.get('ETag')).toBe(etag);
  expect(await response.text()).toBe('');
  expect(home).not.toHaveBeenCalled();
  expect(catchup).not.toHaveBeenCalled();
  expect(scheduled.callbacks).toHaveLength(needsRebuild ? 1 : 0);
  if (needsRebuild) {
    await scheduled.callbacks[0]();
    expect(catchup).toHaveBeenCalledExactlyOnceWith('test-tenant');
  }
});
