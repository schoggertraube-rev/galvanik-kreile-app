import { readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import postgres from "postgres";

const migrations = new URL("../supabase/migrations/", import.meta.url);
const filePattern = /^(\d{14})_(.+)\.sql$/;
const destructive = /\b(?:drop\s+table|truncate|delete\s+from)\b/i;
const transactionControl = /(?:^|;)\s*(?:(?:begin|start\s+transaction)(?:\s+transaction)?|commit|rollback|abort|end\s+work)\s*;/im;

export async function applyMigrations(sql, sourceDirectory = migrations) {
  // Der transaktionsgebundene Advisory Lock gilt auch am Pooler bis zum
  // gemeinsamen Commit der SQL-Dateien und Ledger-Zeilen.
  return sql.begin(async tx => {
    await tx.unsafe("SELECT pg_advisory_xact_lock(7500812921222026::bigint)");
    await tx.unsafe("CREATE SCHEMA IF NOT EXISTS supabase_migrations;"
      + "CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations "
      + "(version text PRIMARY KEY, name text, statements text[])");
    const history = await tx.unsafe("SELECT version FROM supabase_migrations.schema_migrations");
    const known = new Set(history.map(row => row.version));
    const versions = new Set();
    const pending = [];
    for (const file of (await readdir(sourceDirectory)).filter(name => name.endsWith(".sql")).sort()) {
      const match = filePattern.exec(file);
      if (!match || versions.has(match[1])) throw new Error("MIGRATION_DATEINAME " + file);
      const [, version, name] = match;
      versions.add(version);
      if (known.has(version)) continue;
      const source = await readFile(new URL(file, sourceDirectory), "utf8");
      const sqlText = source.replace(/\/\*[\s\S]*?\*\/|--[^\r\n]*/g, " ");
      if (destructive.test(source) || destructive.test(sqlText)) throw new Error("MIGRATION_OWNER_FREIGABE_FEHLT " + file);
      if (transactionControl.test(sqlText)) throw new Error("MIGRATION_EIGENE_TRANSAKTION " + file);
      pending.push({ file, version, name, source });
    }
    for (const { file, version, name, source } of pending) {
      try {
        await tx.unsafe(source);
        await tx.unsafe("INSERT INTO supabase_migrations.schema_migrations (version, name, statements) VALUES ($1, $2, $3::text[])",
          [version, name, [source]]);
      } catch (error) {
        // Dateiname und SQLSTATE genügen. Keine SQL- oder Verbindungsdaten ausgeben.
        throw new Error("MIGRATION_FEHLGESCHLAGEN " + file + " (" + (error.code ?? "SQL") + ")");
      }
    }
    return pending.map(({ file }) => file);
  });
}

/** @param {{ VERCEL_ENV?: string, DATABASE_URL?: string }} env */
export async function migrateDeploy(env = process.env, log = console.log) {
  if (env.VERCEL_ENV !== "production") {
    log("Migrationslauf übersprungen (kein Produktionsdeploy)");
    return;
  }
  if (!env.DATABASE_URL) throw new Error("MIGRATION_DB_VERBINDUNG_FEHLT");
  const sql = postgres(env.DATABASE_URL, { prepare: false, max: 1, onnotice: () => {} });
  try {
    const applied = await applyMigrations(sql);
    for (const file of applied) log("Migration angewendet " + file);
    if (!applied.length) log("Keine ausstehenden Migrationen");
  } finally {
    await sql.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await migrateDeploy();
  } catch (error) {
    console.error(error.message.startsWith("MIGRATION_")
      ? error.message
      : "MIGRATIONSLAUF_FEHLGESCHLAGEN (" + (error.code ?? "DB") + ")");
    process.exitCode = 1;
  }
}
