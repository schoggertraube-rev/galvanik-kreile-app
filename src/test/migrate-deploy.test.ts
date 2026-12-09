// @vitest-environment node
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { expect, it, vi } from "vitest";
import { applyMigrations, migrateDeploy } from "../../scripts/migrate-deploy.mjs";

it("überspringt Preview und lokale Builds ohne DB-Verbindung", async () => {
  const log = vi.fn();
  await migrateDeploy({ VERCEL_ENV: "preview" }, log);
  await migrateDeploy({}, log);
  expect(log.mock.calls).toEqual(Array.from({ length: 2 }, () => ["Migrationslauf übersprungen (kein Produktionsdeploy)"]));
  await expect(migrateDeploy({ VERCEL_ENV: "production" }, log)).rejects.toThrow("MIGRATION_DB_VERBINDUNG_FEHLT");
});

const testUrl = process.env.KREILE_MIGRATION_TEST_URL;
it.skipIf(!testUrl)("wendet im lokalen Replay nur die fehlende Migration an", async () => {
  const address = new URL(testUrl!);
  expect(address.hostname).toBe("127.0.0.1");
  expect(address.pathname).toMatch(/^\/kreile_mig01_test_[a-f0-9]+$/);
  const db = postgres(testUrl!, { onnotice: () => {} });
  const dir = await mkdtemp(join(tmpdir(), "kreile-mig01-"));
  const applied = "20261203000100_vorhanden.sql";
  const missing = "20261203000101_test.sql";
  try {
    await db.unsafe("CREATE SCHEMA supabase_migrations; CREATE TABLE supabase_migrations.schema_migrations "
      + "(version text PRIMARY KEY, name text, statements text[]); "
      + "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('20261203000100','vorhanden')");
    await writeFile(join(dir, applied), "SELECT 1 / 0;");
    await writeFile(join(dir, missing), "CREATE TABLE public.mig01_replay (id int); INSERT INTO public.mig01_replay VALUES (1);");
    const source = pathToFileURL(dir + sep);
    expect(await applyMigrations(db, source)).toEqual([missing]);
    expect(await applyMigrations(db, source)).toEqual([]);
    expect(await db.unsafe("SELECT id FROM public.mig01_replay")).toEqual([{ id: 1 }]);
    expect(await db.unsafe("SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version")).toEqual([
      { version: "20261203000100", name: "vorhanden" }, { version: "20261203000101", name: "test" },
    ]);
  } finally {
    await db.end();
    for (const file of [applied, missing]) await unlink(join(dir, file)).catch(() => {});
    await rmdir(dir);
  }
});
