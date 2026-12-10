import { execFileSync, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const root = new URL("../", import.meta.url);
const project = "kreile_ost_3dfa167f";
const databaseName = "kreile_inventur_20261208";
const dbContainer = "supabase_db_" + project;
const apiContainer = "supabase_kong_" + project;
const storageContainer = "supabase_storage_" + project;

function docker(args) {
  try {
    return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 8000 }).trim();
  } catch {
    throw Error("TEST_ZIEL_FALSCH Â· Der isolierte Docker-Stapel ist nicht erreichbar.");
  }
}

function containerEnv(container) {
  return Object.fromEntries(JSON.parse(docker(["inspect", "--format", "{{json .Config.Env}}", container]))
    .map(entry => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]));
}

export function loadPilotTestEnv() {
  const file = new URL(".env.docker-test", root);
  if (!existsSync(file)) throw Error("TEST_ZIEL_FALSCH Â· .env.docker-test fehlt.");
  const { DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL } = parseEnv(readFileSync(file, "utf8"));
  const dbTarget = /^postgres(?:ql)?:\/\/postgres@(127\.0\.0\.1|localhost):55622\/kreile_inventur_20261208$/;
  const apiTarget = /^http:\/\/(127\.0\.0\.1|localhost):55621\/?$/;
  if (!dbTarget.test(DATABASE_URL ?? "") || !apiTarget.test(NEXT_PUBLIC_SUPABASE_URL ?? "")) {
    throw Error("TEST_ZIEL_FALSCH Â· Erlaubt sind nur die Ports und die Datenbank des isolierten Docker-TEST.");
  }
  for (const name of [".env", ".env.local", ".env.production", ".env.production.local"]) {
    if (existsSync(new URL(name, root))) throw Error("TEST_ZIEL_FALSCH Â· ZusÃ¤tzliche Next-Env-Datei " + name);
  }
  if (!docker(["port", dbContainer, "5432/tcp"]).split(/\r?\n/).some(line => line.endsWith(":55622"))
    || !docker(["port", apiContainer, "8000/tcp"]).split(/\r?\n/).some(line => line.endsWith(":55621"))
    || docker(["exec", dbContainer, "psql", "-U", "postgres", "-d", databaseName, "-Atc", "select current_database()"]) !== databaseName) {
    throw Error("TEST_ZIEL_FALSCH Â· Docker-Ports und Datenbank stimmen nicht Ã¼berein.");
  }
  const db = containerEnv(dbContainer);
  const storage = containerEnv(storageContainer);
  if (!db.POSTGRES_PASSWORD || !db.JWT_SECRET || !storage.ANON_KEY || !storage.SERVICE_KEY) {
    throw Error("TEST_ZIEL_FALSCH Â· Lokale Docker-Zugangsdaten fehlen.");
  }

  const url = new URL(DATABASE_URL);
  url.hostname = "127.0.0.1";
  url.password = db.POSTGRES_PASSWORD;
  const osEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(path|pathext|systemroot|windir|comspec|appdata|localappdata|userprofile|home|temp|tmp|programfiles(?:\(x86\))?)$/i.test(name)));
  return {
    ...osEnv,
    DATABASE_URL: url.href,
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55621",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: storage.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: storage.SERVICE_KEY,
    APP_SESSION_SECRET: createHmac("sha256", db.JWT_SECRET).update(databaseName).digest("hex"),
    NEXT_TELEMETRY_DISABLED: "1",
  };
}

function standaloneServer() {
  const entry = new URL(".next/standalone/server.js", root);
  const staticFiles = new URL(".next/static/", root);
  if (!existsSync(entry) || !existsSync(staticFiles)) {
    throw Error("TEST_BUILD_FEHLT · Zuerst node scripts/pilot-test-start.mjs --build ausführen.");
  }
  cpSync(staticFiles, new URL(".next/standalone/.next/static/", root), { recursive: true });
  const publicFiles = new URL("public/", root);
  if (existsSync(publicFiles)) cpSync(publicFiles, new URL(".next/standalone/public/", root), { recursive: true });
  return fileURLToPath(entry);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const env = loadPilotTestEnv();
    const build = process.argv[2] === "--build";
    const args = build
      ? [process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"]]
      : [process.execPath, [standaloneServer()]];
    const result = spawnSync(args[0], args[1], {
      cwd: fileURLToPath(root), env: build ? env : { ...env, PORT: "3341", HOSTNAME: "0.0.0.0" }, stdio: "inherit", shell: build && process.platform === "win32",
    });
    if (result.error) throw Error("TEST_PROZESS_FEHLER Â· " + (result.error.code ?? "START"));
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
