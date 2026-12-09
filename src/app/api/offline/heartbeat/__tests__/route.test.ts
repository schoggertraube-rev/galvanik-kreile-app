// @vitest-environment node
import type { SQL } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from '../handler';

const fixture = vi.hoisted(() => ({ acquire: vi.fn(), query: vi.fn() }));
type Connection = { unsafe: typeof fixture.query };

vi.mock('@/db', async () => {
  const { PgDialect } = await import('drizzle-orm/pg-core');
  const { withPageReadQueryLimits } = await import('@/db/readBudget');
  const dialect = new PgDialect();
  const native = withPageReadQueryLimits({
    begin(mode: string, callback: (connection: Connection) => Promise<void>) {
      return fixture.acquire(mode, callback) as Promise<void>;
    },
  });
  return { db: { transaction(
    run: (tx: { execute: (query: SQL) => Promise<unknown> }) => Promise<void>,
    settings: { accessMode: string },
  ) {
    return native.begin(settings.accessMode, connection => run({
      execute: query => connection.unsafe(dialect.sqlToQuery(query).sql),
    }));
  } } };
});

beforeEach(async () => {
  await import('@/db');
  fixture.acquire.mockReset();
  fixture.query.mockReset().mockResolvedValue([]);
});
afterEach(() => { vi.useRealTimers(); });

it('responds without data after a read-only database acknowledgement', async () => {
  fixture.acquire.mockImplementation(async (_mode, run: (connection: Connection) => Promise<void>) =>
    run({ unsafe: fixture.query }));
  const response = await GET();
  expect(response.status).toBe(204);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.text()).toBe('');
  expect(fixture.acquire).toHaveBeenCalledWith('read only', expect.any(Function));
  expect(fixture.query).toHaveBeenCalledWith("SELECT set_config('statement_timeout',$1,true)", [expect.any(String)]);
  expect(fixture.query).toHaveBeenCalledWith('SELECT 1');
});

it('reports database unavailability within the read deadline if acquisition never returns', async () => {
  vi.useFakeTimers();
  fixture.acquire.mockImplementation(() => new Promise(() => {}));
  const reply = GET();
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(1_500);
  const response = await reply;
  expect(response.status).toBe(503);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({ code: 'DATENBANK_NICHT_ERREICHBAR' });
  expect(fixture.query).not.toHaveBeenCalled();
});
