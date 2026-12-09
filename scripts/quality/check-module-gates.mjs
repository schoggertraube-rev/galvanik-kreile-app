// S1 Gate (D-ARCH-008 / ARCHITEKTUR_MODULE_PATH1.md §2 + §5): die Modul-Naehte als
// AUSFUEHRBARE Pruefung, nicht als Prosa. Dependency-frei, deterministisch, testbar
// (src/test/s1_module_gates.test.ts beweist, dass jede Naht bei Verstoss ROT wird).
//
// Naht 1  Manifest je Modul:  src/modules/<fach>/<fach>.manifest.json valide gegen
//         docs/architecture/MODULE_MANIFEST.schema.json, moduleId == Ordnername,
//         public.ts client-sicher vorhanden; optionale server-public.ts ist explizit
//         server-only. publicExports bindet Symbol und genaue Fassade.
//         Ablage: nichts vom Fach ausserhalb src/modules/<fach>/ (kein src/app|components|
//         lib|features|hooks|contexts/<fach>).
// Naht 2  Positive Fassade: Browser-/UI-Vertrag nur ueber public; Commands nur ueber
//         server-public aus serverseitigen App-Actions/Real-DB-Tests. Tiefimport = FAIL.
// Naht 3  Tenant-Literal: ESLint (S0). Hier nicht doppelt.
// Naht 4  Cross-Modul-Fakten NUR ueber v_*-Views: SQL in src/modules/<fach>/ darf
//         public./private.-Tabellen nur anfassen, wenn ownsTables sie dem Modul zuordnet,
//         oder wenn es eine in irgendeinem Manifest deklarierte public.v_*-View ist.
// Naht 5  UI-Vertrag: verworfene Stationsband-/Transport-Home-Bausteine und -Texte
//         (00_UI_REFERENZ_KANONISCH.md "VERWORFEN") = FAIL. Bestehende Altlasten stehen in
//         quality/module-gates-baseline.json (shrink-only, gegen Basis-Baseline geprueft;
//         S4 leert sie).
// Naht 6  AGENTS.md verweist auf ARCHITEKTUR_MODULE_PATH1.md.
// Naht 7  Die breite KR-00G-Git-Attribut-Ausnahme fuer docs/module/** darf nur
//         die 225 source-gelockten Referenzimporte treffen. Neue oder fehlende
//         Dateien sowie unvollstaendige Attribute = FAIL.
//
// Aufruf:  node scripts/quality/check-module-gates.mjs [--root <dir>]
//            [--base-baseline <quality/module-gates-baseline.json der Basis>]
//            [--schema <MODULE_MANIFEST.schema.json der Basis>] [--update]
// Geschuetzt (eslint-ratchet.yml): Basis-Skript + Basis-Baseline + Basis-Schema gegen den
// Kandidatenbaum — ein Kandidat kann das Gate nicht durch Aendern von Skript/Baseline/Schema umgehen.
// Exit 0 = alle Naehte halten. Exit 1 = mindestens ein Verstoss (Datei:Zeile im Output).

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { checkAuthorityRepository } from "./check-authoritative-sources.mjs";

export const BASELINE_PATH = "quality/module-gates-baseline.json";
export const SCHEMA_PATH = "docs/architecture/MODULE_MANIFEST.schema.json";
export const MODULES_DIR = "src/modules";
export const AGENTS_REQUIRED_REFERENCE = "ARCHITEKTUR_MODULE_PATH1.md";
export const KR00G_SOURCE_LOCK_PATH = "docs/project/KR-00G_SOURCE_LOCKS_2026-09-29.md";
export const KR00G_EXPECTED_SOURCE_COUNT = 225;
export const KR00G_EXPECTED_MODULE_COUNT = 222;
export const KR00G_REFERENCE_ATTRIBUTE_LINES = [
  "docs/module/** -text -whitespace",
  "docs/project/BUILDPLAN_KREILE_BIS_LIVE_2026-09-28_FINAL.md -text -whitespace",
  "docs/project/00_OFFENE_PUNKTE_KREILE_2026-09-26.md -text -whitespace",
  "docs/project/PRUEFUNG_DOSSIERS_2026-09-26.md -text -whitespace",
];
export const LEGACY_ARCHIVE_ROOT = "docs/project/history/legacy-sources/2026-10-11";
export const LEGACY_ARCHIVE_MIN_FILES = 277;
export const LEGACY_ARCHIVE_ATTRIBUTE_LINE =
  "docs/project/history/legacy-sources/2026-10-11/** -text -whitespace";
const LIVE_PLAN_PATH = "docs/delivery/KREILE_LIVE_PLAN_V1.json";

// Naht 5 — verworfen laut docs/project/linie/ui/00_UI_REFERENZ_KANONISCH.md + MODULKARTE_KANON.md
export const FORBIDDEN_UI_IDENTIFIERS = [
  "WorkflowStrip",
  "TabletTopFlowNav",
  "TopWorkflowBar",
  "WarendurchlaufStationNav",
  "ThemeToggle",
];
export const FORBIDDEN_UI_TEXTS = [
  "Station öffnen",
  "In Galvanik starten",
  "Als Nächstes",
];

// Ordner, in denen ein Fach NICHT mehr liegen darf, sobald src/modules/<fach>/ existiert.
export const LEGACY_DOMAIN_PARENTS = [
  "src/app",
  "src/components",
  "src/lib",
  "src/features",
  "src/hooks",
  "src/contexts",
];
const NEXT_COMPOSITION_ENTRYPOINTS = new Set(["page.tsx", "layout.tsx", "loading.tsx", "error.tsx", "not-found.tsx"]);
const NEXT_COMPOSITION_ENTRYPOINT = /(?:^|\/)(?:page|layout|loading|error|not-found)\.(?:js|jsx|ts|tsx)$/;
const APP_ADAPTER_NAME = /^[A-Z][A-Za-z0-9]*AppAdapter\.tsx$/;
const APP_ADAPTER_FILE = /appadapter\.(?:tsx|jsx|js|ts)$/i;
const ADAPTER_FORBIDDEN_PACKAGE = /^@supabase(?:\/|$)/i;
const ADAPTER_FORBIDDEN_TARGET = /(?:^|\/)(?:supabase|db|database|commands?|repositories?|privilegeddb)(?:\/|$)|(?:^|\/)[^/]*(?:command|repo(?:sitory)?)$/i;
const ADAPTER_GENERIC_ROUTE_TUNNEL = /\b(?:href|url|route|pathname|[A-Za-z_$][\w$]*(?:href|url|route|pathname))\??\s*:\s*string\b/i;
const SERVER_ACTION_FILE = /^src\/app\/actions\/[^/]+\.actions\.ts$/;
const REAL_DB_TEST_FILE = /^src\/test\/.+\.integration\.test\.ts$/;
// E2 Projektor, PL 22.11. 04:3x (Entscheid 04:25:53): exactly one named root.
const TODAY_PROJECTOR_FILE = 'src/lib/server/todayProjection.ts';
const TODAY_TAG_COMPOSITION_FILE = 'src/lib/server/todayProjectionSchedule.ts';
const TODAY_TAG_SOURCE_MODULES = new Set(['orders', 'eingang', 'accounting', 'complaints', 'quotes', 'tasks', 'fundament', 'takt']);
const TODAY_PROJECTOR_READ_FACADES = new Map([
  ['fundament',new Set(['readTodayReadSettings','readPageReadSettings','readCompanyLetterSettings','readShippingSettingsInTransaction','readBetriebsruheInTransaction'])],
  ['orders',new Set(['readManualShipping','readManualShippingBatch'])],
  ['accounting',new Set(['readInvoiceVat','readCustomerCreditInTransaction'])],
  ['customers',new Set([
    'readCustomerProfile',
    'readCustomerProfiles', // E2 Batchleser, PL 22.11. 08:1x
  ])],
  ['quotes',new Set(['listOpenQuotesCommand','readQuoteCommand','readQuoteActors'])],
  ['complaints',new Set(['readComplaintsForAuthorization'])],
  ['eingang',new Set(['readIntakeMessagesForAuthorization'])],
  ['tasks',new Set(['readTaskForAuthorization','readQuoteFollowupTasksForToday','liesAufgabenFuerTag'])],
  ['takt',new Set(['liesTaktAusfallZeilen'])],
]);
const SERVER_ONLY_SPEC = /^(?:server-only|postgres(?:\/|$)|drizzle-orm(?:\/|$)|@supabase(?:\/|$)|node:)|^@\/(?:db(?:\/|$)|lib\/server\/privilegedDb(?:\/|$)|lib\/supabase(?:\/|$)|utils\/supabase(?:\/|$))/;
const ENTRYPOINT_BASELINE_STATUS = "TRANSITIONAL_BOOTSTRAP_SHRINK_ONLY";
const ENTRYPOINT_BOOTSTRAP_PACKAGE = "PATH1_ENTRYPOINT_BASELINE_BOOTSTRAP";

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".mdx"]);
const SQL_EXTENSIONS = new Set([...CODE_EXTENSIONS, ".sql"]);
// Red-Team P0: NUR node_modules/.git ueberspringen — ein Ordner namens build/ oder out/
// unter src/ ist Quellcode und wird gescannt.
const SKIP_DIRS = new Set(["node_modules", ".git"]);

// ── Hilfen ────────────────────────────────────────────────────────────────────

function toPosix(p) {
  return p.replaceAll("\\", "/");
}
// Symlinks (Red-Team P0): werden verfolgt, muessen aber innerhalb <root> bleiben —
// sonst Befund (Dateien ausserhalb waeren fuer das Gate unsichtbar). Schleifenschutz via Realpath.
function walk(root, relDir, out, seen = new Set(), findings = null, skipDirs = SKIP_DIRS) {
  const abs = path.join(root, relDir);
  if (!existsSync(abs)) return out;
  const rootReal = realpathSync(root);
  for (const entry of readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (skipDirs.has(entry.name)) continue;
    const rel = toPosix(path.join(relDir, entry.name));
    const entryAbs = path.join(abs, entry.name);
    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      let real;
      try {
        real = realpathSync(entryAbs);
      } catch {
        findings?.push(`[naht2] ${rel}: haengender Symlink`);
        continue;
      }
      if (real !== rootReal && !real.startsWith(rootReal + path.sep)) {
        findings?.push(`[naht2] ${rel}: Symlink zeigt aus dem Repo heraus (${toPosix(real)}) — fuer das Gate unsichtbarer Code ist verboten`);
        continue;
      }
      if (seen.has(real)) continue;
      seen.add(real);
      const st = statSync(real);
      isDir = st.isDirectory();
      isFile = st.isFile();
    }
    if (isDir) walk(root, rel, out, seen, findings, skipDirs);
    else if (isFile) out.push(rel);
  }
  return out;
}

function listFiles(root, relDir, extensions, findings = null) {
  return walk(root, relDir, [], new Set(), findings).filter((f) => extensions.has(path.extname(f)));
}

function listCodeFiles(root, relDir, findings = null) {
  return listFiles(root, relDir, CODE_EXTENSIONS, findings);
}

function asStringArray(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
}

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function readJson(absPath) {
  return JSON.parse(readFileSync(absPath, "utf8"));
}

function listModuleDirs(root) {
  const abs = path.join(root, MODULES_DIR);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

// ── Minimaler JSON-Schema-Validator (genau die Konstrukte, die MODULE_MANIFEST.schema.json nutzt) ──

export function validateAgainstSchema(value, schema, at = "$") {
  const errors = [];
  const type = schema.type;
  if (type === "object") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return [`${at}: erwartet object`];
    }
    for (const key of schema.required ?? []) {
      if (!(key in value)) errors.push(`${at}: Pflichtfeld '${key}' fehlt`);
    }
    const props = schema.properties ?? {};
    for (const [key, child] of Object.entries(value)) {
      if (key === "$schema") continue;
      if (key in props) {
        errors.push(...validateAgainstSchema(child, props[key], `${at}.${key}`));
      } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
        errors.push(...validateAgainstSchema(child, schema.additionalProperties, `${at}.${key}`));
      } else if (schema.additionalProperties === false) {
        errors.push(`${at}: unbekanntes Feld '${key}' (additionalProperties=false)`);
      }
    }
    return errors;
  }
  if (type === "array") {
    if (!Array.isArray(value)) return [`${at}: erwartet array`];
    if (schema.items) value.forEach((item, i) => errors.push(...validateAgainstSchema(item, schema.items, `${at}[${i}]`)));
    return errors;
  }
  if (type === "string") {
    if (typeof value !== "string") return [`${at}: erwartet string`];
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${at}: kuerzer als minLength ${schema.minLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: '${value}' verletzt pattern ${schema.pattern}`);
    return errors;
  }
  return errors;
}

// ── Fassaden-Exportanalyse (TypeScript-AST, Kommentare/Literale sind Daten) ───

function hasModifier(node, kind) {
  return node.modifiers?.some((modifier) => modifier.kind === kind) ?? false;
}

function addBindingNames(name, symbols) {
  if (ts.isIdentifier(name)) {
    symbols.add(name.text);
    return;
  }
  for (const element of name.elements) {
    if (!ts.isOmittedExpression(element)) addBindingNames(element.name, symbols);
  }
}

function facadeDiagnostic(sourceFile, diagnostic) {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
  if (diagnostic.start === undefined) return message;
  const location = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
  return `${location.line + 1}:${location.character + 1}: ${message}`;
}

export function analyzeFacadeExports(source, fileName = "facade.ts") {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const symbols = new Set();
  const errors = [...(sourceFile.parseDiagnostics ?? [])].map((diagnostic) => facadeDiagnostic(sourceFile, diagnostic));
  let hasDefault = false;
  let hasExportEquals = false;
  let hasStarReexport = false;

  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement)) {
      if (statement.isExportEquals) hasExportEquals = true;
      else hasDefault = true;
      continue;
    }

    if (ts.isExportDeclaration(statement)) {
      if (!statement.exportClause || ts.isNamespaceExport(statement.exportClause)) {
        hasStarReexport = true;
        continue;
      }
      for (const element of statement.exportClause.elements) {
        if (!ts.isIdentifier(element.name)) {
          errors.push(`${sourceFile.getLineAndCharacterOfPosition(element.name.getStart(sourceFile)).line + 1}: nicht eindeutig manifestierbarer Exportname`);
        } else if (element.name.text === "default") {
          hasDefault = true;
        } else {
          symbols.add(element.name.text);
        }
      }
      continue;
    }

    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) continue;
    if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
      hasDefault = true;
      continue;
    }

    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) addBindingNames(declaration.name, symbols);
      continue;
    }
    if (
      ts.isFunctionDeclaration(statement)
      || ts.isClassDeclaration(statement)
      || ts.isInterfaceDeclaration(statement)
      || ts.isTypeAliasDeclaration(statement)
      || ts.isEnumDeclaration(statement)
      || ts.isModuleDeclaration(statement)
    ) {
      if (statement.name && ts.isIdentifier(statement.name)) symbols.add(statement.name.text);
      else errors.push(`${sourceFile.getLineAndCharacterOfPosition(statement.getStart(sourceFile)).line + 1}: nicht eindeutig manifestierbare Exportdeklaration`);
      continue;
    }

    errors.push(`${sourceFile.getLineAndCharacterOfPosition(statement.getStart(sourceFile)).line + 1}: nicht unterstützte Exportdeklaration ${ts.SyntaxKind[statement.kind]}`);
  }

  return { symbols, errors, hasDefault, hasExportEquals, hasStarReexport };
}

export function exportedSymbols(source) {
  return analyzeFacadeExports(source).symbols;
}

export function importSources(source) {
  const out = [];
  // Quelle in ' " oder ` (Template ohne Interpolation). Bewusst NICHT erfasst (Design-
  // Grenze, dokumentiert): dynamisch zusammengesetzte Pfade, Aliase ausser @/ (tsconfig
  // wird separat auf genau "@/*" festgenagelt).
  const q = `['"\`]([^'"\`$\\n]+)['"\`]`;
  const patterns = [
    new RegExp(`\\bimport\\s+(?:type\\s+)?[^'"\`;]*?\\bfrom\\s*${q}`, "g"),
    new RegExp(`\\bexport\\s+(?:type\\s+)?(?:\\*(?:\\s+as\\s+[\\w$]+)?|\\{[^}]*\\})\\s*from\\s*${q}`, "g"),
    new RegExp(`\\bimport\\s*${q}`, "g"),
    new RegExp(`\\bimport\\s*\\(\\s*${q}\\s*\\)`, "g"),
    new RegExp(`\\brequire\\s*\\(\\s*${q}\\s*\\)`, "g"),
    new RegExp(`\\b(?:vi|jest)\\.(?:mock|doMock|unmock|importActual|requireActual|importMock)\\s*\\(\\s*${q}`, "g"),
  ];
  for (const re of patterns) {
    for (const m of source.matchAll(re)) out.push({ spec: m[1], index: m.index });
  }
  return out;
}

// Loest einen Import-Spezifizierer auf einen repo-relativen Pfad ohne Endung auf
// (nur @/-Alias und relative Pfade; Pakete -> null).
export function resolveSpec(importerRel, spec) {
  let target;
  if (spec.startsWith("@/")) target = "src/" + spec.slice(2);
  else if (spec.startsWith("./") || spec.startsWith("../")) target = toPosix(path.posix.join(path.posix.dirname(importerRel), spec));
  else return null;
  // Bewusst KEIN /index-Kollaps (Red-Team P1): `@/modules/x/public/index` ist NICHT die Fassade.
  return target.replace(/\.(?:[cm]?[jt]sx?)$/, "");
}

export function moduleOf(relPath) {
  const m = relPath.match(/^src\/modules\/([^/]+)(?:\/|$)/);
  return m ? m[1] : null;
}

function isTypeOnlyReference(source, index) {
  return /^(?:import|export)\s+type\b/.test(source.slice(index, index + 80));
}

function existingCodeTarget(root, target) {
  const candidates = [
    ...[".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"].map((extension) => `${target}${extension}`),
    ...[".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"].map((extension) => `${target}/index${extension}`),
  ];
  return candidates.find((candidate) => existsSync(path.join(root, candidate))) ?? null;
}

function sha256File(absPath) {
  return createHash("sha256").update(readFileSync(absPath)).digest("hex").toUpperCase();
}

function skipTrivia(source, start) {
  let at = start;
  while (at < source.length) {
    const rest = source.slice(at);
    const whitespace = rest.match(/^\s+/);
    if (whitespace) {
      at += whitespace[0].length;
      continue;
    }
    const lineComment = rest.match(/^\/\/[^\r\n]*(?:\r?\n|$)/);
    if (lineComment) {
      at += lineComment[0].length;
      continue;
    }
    const blockComment = rest.match(/^\/\*[\s\S]*?\*\//);
    if (blockComment) {
      at += blockComment[0].length;
      continue;
    }
    break;
  }
  return at;
}

function hasDirectiveInPrologue(source, wanted) {
  let at = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (source.slice(at).startsWith("#!")) {
    const newline = source.indexOf("\n", at);
    at = newline === -1 ? source.length : newline + 1;
  }
  while (at < source.length) {
    at = skipTrivia(source, at);
    const directive = source.slice(at).match(/^(['"])([^'"\r\n]*)\1\s*;/);
    if (!directive) return false;
    if (directive[2] === wanted) return true;
    at += directive[0].length;
  }
  return false;
}

function modulePublicFacades(root, importerRel, source) {
  const modules = new Set();
  for (const { spec } of importSources(source)) {
    const target = resolveSpec(importerRel, spec);
    const facade = target?.match(/^src\/modules\/([^/]+)\/public$/);
    if (facade) modules.add(facade[1]);
  }
  return modules;
}

function adapterAssignedModules(root, adapterRel) {
  return modulePublicFacades(root, adapterRel, readFileSync(path.join(root, adapterRel), "utf8"));
}

function entrypointAssignedModules(root, rel) {
  const source = readFileSync(path.join(root, rel), "utf8");
  const modules = modulePublicFacades(root, rel, source);
  for (const { spec } of importSources(source)) {
    const target = resolveSpec(rel, spec);
    const targetFile = target ? existingCodeTarget(root, target) : null;
    if (targetFile && APP_ADAPTER_NAME.test(path.posix.basename(targetFile))) {
      for (const fach of adapterAssignedModules(root, targetFile)) modules.add(fach);
    }
  }
  return modules;
}

function isForbiddenAdapterImport(root, importerRel, spec) {
  if (ADAPTER_FORBIDDEN_PACKAGE.test(spec)) return true;
  const resolved = resolveSpec(importerRel, spec);
  if (!resolved) return false;
  const targetFile = existingCodeTarget(root, resolved);
  const canonicalTarget = (targetFile ?? resolved).replace(/\.(?:[cm]?[jt]sx?)$/i, "");
  return ADAPTER_FORBIDDEN_TARGET.test(canonicalTarget);
}

function clientFacadeViolation(root, entryRel) {
  const pending = [{ rel: entryRel, chain: [entryRel] }];
  const seen = new Set();
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || seen.has(current.rel)) continue;
    seen.add(current.rel);
    const source = readFileSync(path.join(root, current.rel), "utf8");
    if (hasDirectiveInPrologue(source, "use server")) {
      return `${current.chain.join(" -> ")} erreicht 'use server'`;
    }
    for (const { spec, index } of importSources(source)) {
      if (isTypeOnlyReference(source, index)) continue;
      if (SERVER_ONLY_SPEC.test(spec)) {
        return `${current.chain.join(" -> ")} importiert server-only '${spec}'`;
      }
      const target = resolveSpec(current.rel, spec);
      const targetFile = target ? existingCodeTarget(root, target) : null;
      if (targetFile && !seen.has(targetFile)) {
        pending.push({ rel: targetFile, chain: [...current.chain, targetFile] });
      }
    }
  }
  return null;
}

function todayReadCompositionTree(file,source,allowsDynamicFacade = () => false) {
  const tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
  const first=tree.statements[0];
  if(!first||!ts.isImportDeclaration(first)||first.importClause||!ts.isStringLiteral(first.moduleSpecifier)||first.moduleSpecifier.text!=='server-only')return null;
  let forbiddenDirective=false,wholeFacade=false;
  const isServerFacade=specifier=>/\/server-public$/.test(resolveSpec(file,specifier)??'');
  const visit=node=>{
    if(ts.isExpressionStatement(node)&&ts.isStringLiteral(node.expression)&&node.expression.text==='use server')forbiddenDirective=true;
    if(ts.isCallExpression(node)&&node.arguments.some(argument=>ts.isStringLiteral(argument)&&isServerFacade(argument.text)&&!allowsDynamicFacade(node,argument.text)))wholeFacade=true;
    if(ts.isImportTypeNode(node)&&ts.isLiteralTypeNode(node.argument)&&ts.isStringLiteral(node.argument.literal)&&isServerFacade(node.argument.literal.text))wholeFacade=true;
    ts.forEachChild(node,visit);
  };
  visit(tree);
  return forbiddenDirective||wholeFacade?null:tree;
}

export function validTodayProjectorComposition(source) {
  const tree=todayReadCompositionTree(TODAY_PROJECTOR_FILE,source);
  if(!tree)return false;
  const exports=analyzeFacadeExports(source,TODAY_PROJECTOR_FILE);
  if(exports.errors.length||exports.hasDefault||exports.hasExportEquals||exports.hasStarReexport||[...exports.symbols].sort().join(',')!=='ProjectorAuthorization,rebuildTodayModel,refreshTodayModel')return false;
  if(!tree.statements.some(statement=>ts.isTypeAliasDeclaration(statement)&&statement.name.text==='ProjectorAuthorization'&&hasModifier(statement,ts.SyntaxKind.ExportKeyword)))return false;
  for(const statement of tree.statements){
    if(ts.isExportDeclaration(statement)||ts.isExportAssignment(statement))return false;
    if(!ts.isImportDeclaration(statement)||!ts.isStringLiteral(statement.moduleSpecifier))continue;
    const facade=(resolveSpec(TODAY_PROJECTOR_FILE,statement.moduleSpecifier.text)??'').match(/^src\/modules\/([^/]+)\/server-public$/);
    if(!facade)continue;
    if(facade[1]==='metallkurs')return false;
    const allowed=TODAY_PROJECTOR_READ_FACADES.get(facade[1])??new Set(),bindings=statement.importClause?.namedBindings;
    if(!bindings||!ts.isNamedImports(bindings)||statement.importClause.name)return false;
    if(bindings.elements.some(binding=>{
      const name=(binding.propertyName??binding.name).text;
      return name==='tagQuellen'?TODAY_TAG_SOURCE_MODULES.has(facade[1]):!allowed.has(name);
    }))return false;
  }
  return true;
}

function validTodayTagComposition(source) {
  const tree=todayReadCompositionTree(TODAY_TAG_COMPOSITION_FILE,source);
  if(!tree)return false;
  for(const statement of tree.statements){
    if(!ts.isImportDeclaration(statement)||!ts.isStringLiteral(statement.moduleSpecifier))continue;
    const facade=(resolveSpec(TODAY_TAG_COMPOSITION_FILE,statement.moduleSpecifier.text)??'').match(/^src\/modules\/([^/]+)\/server-public$/);
    if(!facade)continue;
    const clause=statement.importClause,bindings=clause?.namedBindings;
    const allowed = TODAY_TAG_SOURCE_MODULES.has(facade[1]) ||
      statement.moduleSpecifier.text === '@/modules/metallkurs/server-public';
    if(!allowed||!clause||clause.name||clause.isTypeOnly||
        !bindings||!ts.isNamedImports(bindings)||bindings.elements.length!==1)return false;
    const [binding]=bindings.elements;
    if(binding.isTypeOnly||(binding.propertyName??binding.name).text!=='tagQuellen')return false;
  }
  return true;
}

function validNamedServerFacadeReaders(file, source, readersByFacade, singleReader = false) {
  const tree = todayReadCompositionTree(file, source, (call, specifier) => {
    if (singleReader || call.expression.kind !== ts.SyntaxKind.ImportKeyword ||
        !ts.isAwaitExpression(call.parent) || !ts.isVariableDeclaration(call.parent.parent)) return false;
    const binding = call.parent.parent.name;
    const allowed = readersByFacade.get(specifier);
    return allowed && ts.isObjectBindingPattern(binding) && binding.elements.length > 0 &&
      binding.elements.every(element => {
        const name = element.propertyName ?? element.name;
        return !element.dotDotDotToken && ts.isIdentifier(name) && allowed.includes(name.text);
      });
  });
  if (!tree) return false;
  const imports = tree.statements.filter(statement =>
    ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) &&
    (resolveSpec(file, statement.moduleSpecifier.text) ?? '').endsWith('/server-public'));
  if (singleReader && imports.length !== 1) return false;
  return imports.every(statement => {
    const allowed = readersByFacade.get(statement.moduleSpecifier.text);
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    return allowed && clause && !clause.name && !clause.isTypeOnly &&
      bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 &&
      (!singleReader || bindings.elements.length === 1) &&
      bindings.elements.every(binding => !binding.isTypeOnly && allowed.includes((binding.propertyName ?? binding.name).text));
  });
}

function validNamedServerFacadeReader(file, source, facadePath, readerName) {
  return validNamedServerFacadeReaders(file, source, new Map([[facadePath, [readerName]]]), true);
}

export function allowedServerFacadeConsumer(file, source) {
  if(file===TODAY_PROJECTOR_FILE)return validTodayProjectorComposition(source);
  if(file===TODAY_TAG_COMPOSITION_FILE)return validTodayTagComposition(source);
  if (file === 'src/lib/server/ordersListRead.ts') return validNamedServerFacadeReaders(file, source, new Map([
    ['@/modules/fundament/server-public', ['readBetriebsruheInTransaction', 'readShippingSettings']],
    ['@/modules/orders/server-public', ['readFinishedDispatchQueue']],
    ['@/modules/customers/server-public', ['readCustomerProfiles']],
    ['@/modules/accounting/server-public', ['readInvoiceVat']],
  ]));
  if(file==='src/lib/server/weekPlanPort.ts')return validNamedServerFacadeReader(
    file, source, '@/modules/fundament/server-public', 'readBetriebsruheInTransaction',
  );
  if(file==='src/modules/metallkurs/server/abruf.ts')return validNamedServerFacadeReader(
    file, source, '@/modules/fundament/server-public', 'readMetallkursEinstellungenInTransaction',
  );
  const taktJobsFile = 'src/modules/takt/jobs.ts';
  const taktRoutes = new Set([
    'src/app/api/takt/handler.ts',
    'src/app/api/heute/neuaufbau/handler.ts',
    'src/app/api/heute/modell/handler.ts',
  ]);
  if (file === taktJobsFile || taktRoutes.has(file)) {
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    let dynamicFacadeReference = false;
    const visit = node => {
      if (ts.isCallExpression(node) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
           ts.isIdentifier(node.expression) && node.expression.text === 'require')) {
        // The Takt entrypoints must use only statically named facade imports.
        // A computed specifier cannot prove the name set and is rejected too.
        const argument = node.arguments[0];
        if (!argument || !ts.isStringLiteral(argument) && !ts.isNoSubstitutionTemplateLiteral(argument) ||
            /^src\/modules\/[^/]+\/server-public$/.test(resolveSpec(file, argument.text) ?? '')) {
          dynamicFacadeReference = true;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
    if (dynamicFacadeReference) return false;
    const fundamentReaders = new Set([
      'readBetriebswaechterEinstellungenInTransaction', 'readLoggingSettings',
      'isFeatureEnabled', 'readTenantFeatures', 'readPackageSwitches',
      'readPackageSwitchValuesForTakt',
      'readErkennungsEinstellungenInTransaction',
      'stelleTaktSystemakteurBereitInTransaction',
    ]);
    for (const statement of tree.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const facade = (resolveSpec(file, statement.moduleSpecifier.text) ?? '').match(/^src\/modules\/([^/]+)\/server-public$/);
      if (!facade) continue;
      const clause = statement.importClause;
      if (!clause || clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) return false;
      if (taktRoutes.has(file) && facade[1] !== 'takt') return false;
      for (const binding of clause.namedBindings.elements) {
        const importedName = (binding.propertyName ?? binding.name).text;
        if (file === taktJobsFile && importedName !== 'taktJobs' &&
            !(facade[1] === 'fundament' && fundamentReaders.has(importedName))) return false;
      }
    }
    return true;
  }
  if (REAL_DB_TEST_FILE.test(file)) return true;
  return SERVER_ACTION_FILE.test(file) && hasDirectiveInPrologue(source, "use server");
}

function isReexportReference(source, index) {
  return /^\s*export\b/.test(source.slice(index));
}

function isAppAdapterFile(rel) {
  return rel.startsWith("src/app/") && APP_ADAPTER_FILE.test(path.posix.basename(rel));
}

function gateAppCompositionFile(root, rel, fach, findings) {
  const prefix = `src/app/${fach}/`;
  if (!rel.startsWith(prefix)) return false;
  const nested = rel.slice(prefix.length);
  const basename = path.posix.basename(nested);
  const isEntrypoint = NEXT_COMPOSITION_ENTRYPOINTS.has(basename);
  if (isAppAdapterFile(rel)) return true;
  if (!isEntrypoint) return false;

  const source = readFileSync(path.join(root, rel), "utf8");
  const imports = importSources(source);
  const moduleFacade = `${MODULES_DIR}/${fach}/public`;
  const adapterRoot = `src/app/${fach}/`;
  let hasCompositionSeam = false;
  for (const { spec, index } of imports) {
    const target = resolveSpec(rel, spec);
    if (target === moduleFacade) {
      hasCompositionSeam = true;
      continue;
    }
    const targetFile = target ? existingCodeTarget(root, target) : null;
    if (targetFile?.startsWith(adapterRoot) && APP_ADAPTER_NAME.test(path.posix.basename(targetFile))) {
      const assignedModules = adapterAssignedModules(root, targetFile);
      if (assignedModules.size === 1 && assignedModules.has(fach)) {
        hasCompositionSeam = true;
        continue;
      }
    }
    if (target) {
      findings.push(`[naht1] ${rel}:${lineOf(source, index)}: Next-Entrypoint darf lokalen Code nur ueber @/modules/${fach}/public oder einen direkten *AppAdapter.tsx komponieren ('${spec}')`);
    }
  }
  if (!hasCompositionSeam) {
    findings.push(`[naht1] ${rel}: App-Kompositionsdatei muss @/modules/${fach}/public konsumieren oder ueber einen direkten *AppAdapter.tsx dorthin fuehren`);
  }
  return true;
}

// AppAdapter sind App-Komposition und duerfen deshalb ausserhalb eines gleichnamigen
// Next-Routenordners liegen. Ihre Zuordnung entsteht ausschliesslich aus genau einer
// kanonischen public-Fassade eines gueltig manifestierten Moduls.
function gateAppAdapters(root, findings, validModules) {
  // `walk` statt Code-Extension-Filter: auch .TSX und andere nicht kanonische
  // Schreibweisen muessen erkannt, inhaltlich geprueft und explizit abgelehnt werden.
  const adapters = walk(root, "src/app", []).filter(isAppAdapterFile);
  for (const rel of adapters) {
    const source = readFileSync(path.join(root, rel), "utf8");
    const facadeModules = new Set();

    if (!APP_ADAPTER_NAME.test(path.posix.basename(rel))) {
      findings.push(`[naht1] ${rel}: AppAdapter-Dateiname muss kanonisch '<PascalCase>AppAdapter.tsx' geschrieben sein`);
    }

    for (const { spec, index } of importSources(source)) {
      const target = resolveSpec(rel, spec);
      const facade = target?.match(/^src\/modules\/([^/]+)\/public$/);
      if (facade) facadeModules.add(facade[1]);
      if (isForbiddenAdapterImport(root, rel, spec)) {
        findings.push(`[naht1] ${rel}:${lineOf(source, index)}: AppAdapter darf keine DB-, Supabase-, Repository- oder Command-Implementierung importieren ('${spec}')`);
      }
    }

    const assigned = [...facadeModules].sort();
    if (assigned.length !== 1) {
      const detail = assigned.length === 0 ? "keine" : `mehrere (${assigned.join(", ")})`;
      findings.push(`[naht1] ${rel}: AppAdapter muss genau eine kanonische Modul-public-Fassade importieren; Zuordnung ist ${detail}`);
    } else if (!validModules.has(assigned[0])) {
      findings.push(`[naht1] ${rel}: AppAdapter-Fassade '@/modules/${assigned[0]}/public' gehoert nicht zu einem gueltigen Manifest`);
    }

    const genericRouteTunnel = source.match(ADAPTER_GENERIC_ROUTE_TUNNEL);
    if (genericRouteTunnel) {
      findings.push(`[naht1] ${rel}:${lineOf(source, genericRouteTunnel.index ?? 0)}: AppAdapter darf keinen breit typisierten href/url/route/pathname:string-Tunnel anbieten`);
    }
  }
}

function listNextEntrypoints(root) {
  return walk(root, "src/app", []).filter((rel) => NEXT_COMPOSITION_ENTRYPOINT.test(rel)).sort();
}

export function collectUnownedEntrypoints(root, validModules = null) {
  const knownModules = validModules ?? new Set(listModuleDirs(root).filter((fach) => (
    existsSync(path.join(root, MODULES_DIR, fach, `${fach}.manifest.json`))
    && existsSync(path.join(root, MODULES_DIR, fach, "public.ts"))
  )));
  return listNextEntrypoints(root)
    .filter((rel) => {
      const assigned = [...entrypointAssignedModules(root, rel)];
      return assigned.length !== 1 || !knownModules.has(assigned[0]);
    })
    .map((rel) => ({ path: rel, sha256: sha256File(path.join(root, rel)) }));
}

function missionAllowsEntrypointBootstrap(root, expectedCount) {
  const missionPath = path.join(root, "missions/F1_ORDER_TO_CASH_PILOT_001.yml");
  if (!existsSync(missionPath)) return false;
  const mission = readFileSync(missionPath, "utf8");
  return /^active_package:\s*PATH1_ENTRYPOINT_BASELINE_BOOTSTRAP\s*$/m.test(mission)
    && /^entrypoint_baseline_bootstrap_status:\s*OWNER_APPROVED_ONE_TIME\s*$/m.test(mission)
    && new RegExp(`^entrypoint_baseline_expected_count:\\s*${expectedCount}\\s*$`, "m").test(mission);
}

function entrypointEntries(section, findings, label) {
  if (section === undefined) return null;
  if (!section || typeof section !== "object" || Array.isArray(section)) {
    findings.push(`[naht1] ${label}: entrypointContract muss ein Objekt sein`);
    return [];
  }
  const allowedKeys = new Set(["$comment", "status", "entries"]);
  for (const key of Object.keys(section)) {
    if (!allowedKeys.has(key)) findings.push(`[naht1] ${label}: entrypointContract enthaelt unbekanntes Feld '${key}'`);
  }
  if (section.status !== ENTRYPOINT_BASELINE_STATUS) {
    findings.push(`[naht1] ${label}: entrypointContract.status muss '${ENTRYPOINT_BASELINE_STATUS}' sein`);
  }
  if (!Array.isArray(section.entries)) {
    findings.push(`[naht1] ${label}: entrypointContract.entries muss ein Array sein`);
    return [];
  }
  const entries = [];
  const seen = new Set();
  let previous = "";
  for (const [index, entry] of section.entries.entries()) {
    const at = `${label}: entrypointContract.entries[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      findings.push(`[naht1] ${at} muss ein Objekt sein`);
      continue;
    }
    const keys = Object.keys(entry).sort();
    if (keys.join(",") !== "path,sha256") findings.push(`[naht1] ${at} darf nur path und sha256 enthalten`);
    if (typeof entry.path !== "string" || !NEXT_COMPOSITION_ENTRYPOINT.test(entry.path)) {
      findings.push(`[naht1] ${at}.path ist kein echter Next-Kompositions-Entrypoint`);
      continue;
    }
    if (typeof entry.sha256 !== "string" || !/^[A-F0-9]{64}$/.test(entry.sha256)) {
      findings.push(`[naht1] ${at}.sha256 muss ein uppercase SHA-256 sein`);
      continue;
    }
    if (seen.has(entry.path)) findings.push(`[naht1] ${at}.path '${entry.path}' ist doppelt`);
    if (previous && entry.path.localeCompare(previous) <= 0) findings.push(`[naht1] ${label}: entrypointContract.entries muss streng nach Pfad sortiert sein`);
    seen.add(entry.path);
    previous = entry.path;
    entries.push({ path: entry.path, sha256: entry.sha256 });
  }
  return entries;
}

function gateAppEntrypoints(root, findings, validModules, baseline, baseBaseline) {
  const entries = entrypointEntries(baseline.entrypointContract, findings, BASELINE_PATH);
  const entryMap = new Map((entries ?? []).map((entry) => [entry.path, entry.sha256]));
  const actual = new Set(listNextEntrypoints(root));

  for (const rel of actual) {
    const assigned = [...entrypointAssignedModules(root, rel)].sort();
    const validAssignment = assigned.length === 1 && validModules.has(assigned[0]);
    if (validAssignment) {
      if (entryMap.has(rel)) findings.push(`[naht1] ${BASELINE_PATH}: '${rel}' ist jetzt Modul '${assigned[0]}' zugeordnet und muss aus entrypointContract entfernt werden (shrink-only)`);
      continue;
    }
    if (assigned.length > 0) {
      const detail = assigned.length > 1 ? `mehrdeutig (${assigned.join(", ")})` : `ungueltig (${assigned[0]})`;
      findings.push(`[naht1] ${rel}: Next-Entrypoint hat keine eindeutige gueltige Manifest-Fassade; Zuordnung ist ${detail}`);
      continue;
    }
    const expectedHash = entryMap.get(rel);
    if (!expectedHash) {
      findings.push(`[naht1] ${rel}: neuer unowned Next-Entrypoint ohne gueltige Manifest-Fassade und ohne geschuetzten Legacy-Eintrag`);
      continue;
    }
    const actualHash = sha256File(path.join(root, rel));
    if (actualHash !== expectedHash) {
      findings.push(`[naht1] ${rel}: Legacy-Entrypoint-Hash driftet (${expectedHash} -> ${actualHash}); modularisieren statt rehashen`);
    }
  }
  for (const rel of entryMap.keys()) {
    if (!actual.has(rel)) findings.push(`[naht1] ${BASELINE_PATH}: Legacy-Entrypoint '${rel}' fehlt und muss aus entrypointContract entfernt werden (shrink-only)`);
  }

  const baseEntries = entrypointEntries(baseBaseline?.entrypointContract, findings, "Basis-Baseline");
  if (baseBaseline && baseEntries === null && entries !== null) {
    if (!missionAllowsEntrypointBootstrap(root, entries.length)) {
      findings.push(`[naht1] ${BASELINE_PATH}: erstmaliger entrypointContract ist nur im owner-freigegebenen Paket ${ENTRYPOINT_BOOTSTRAP_PACKAGE} erlaubt`);
    }
  } else if (baseEntries !== null) {
    if (entries === null) {
      findings.push(`[naht1] ${BASELINE_PATH}: geschuetzter entrypointContract darf nicht entfernt werden`);
    } else {
      const baseMap = new Map(baseEntries.map((entry) => [entry.path, entry.sha256]));
      for (const entry of entries) {
        if (!baseMap.has(entry.path)) findings.push(`[naht1] ${BASELINE_PATH}: neuer Legacy-Entrypoint '${entry.path}' ist verboten; Baseline darf nur schrumpfen`);
        else if (baseMap.get(entry.path) !== entry.sha256) findings.push(`[naht1] ${BASELINE_PATH}: Hash fuer '${entry.path}' darf nicht aktualisiert werden`);
      }
    }
  }
}

export function bootstrapEntrypointBaseline(root) {
  const baselinePath = path.join(root, BASELINE_PATH);
  const baseline = existsSync(baselinePath) ? readJson(baselinePath) : { uiContract: { allowedLegacyFiles: [] } };
  if (baseline.entrypointContract !== undefined) throw new Error("entrypointContract existiert bereits; Rebootstrap/Rehash ist verboten");
  const manifestFindings = [];
  const { validModules } = gateManifests(root, manifestFindings, null);
  if (manifestFindings.length > 0) throw new Error(`Bootstrap verweigert: Modulvertrag ist nicht gruen (${manifestFindings[0]})`);
  const entries = collectUnownedEntrypoints(root, validModules);
  if (!missionAllowsEntrypointBootstrap(root, entries.length)) {
    throw new Error(`Bootstrap verweigert: Mission muss ${ENTRYPOINT_BOOTSTRAP_PACKAGE} und expected_count=${entries.length} binden`);
  }
  baseline.entrypointContract = {
    $comment: "Einmaliger Owner-Bootstrap 2026-09-15. Pfad+SHA-256, strikt shrink-only; niemals rehashen oder erweitern.",
    status: ENTRYPOINT_BASELINE_STATUS,
    entries,
  };
  mkdirSync(path.dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
  return entries;
}

// ── Naht 1: Manifest je Modul + Ablage ───────────────────────────────────────

function gateManifests(root, findings, schemaPath) {
  const modules = listModuleDirs(root);
  const schemaAbs = schemaPath ?? path.join(root, SCHEMA_PATH);
  if (modules.length > 0 && !existsSync(schemaAbs)) {
    findings.push(`[naht1] ${SCHEMA_PATH}: Schema fehlt, Manifeste nicht pruefbar`);
    return { modules, manifests: new Map(), validModules: new Set() };
  }
  const schema = modules.length > 0 ? readJson(schemaAbs) : null;
  const manifests = new Map();
  const validModules = new Set();
  for (const fach of modules) {
    const manifestFindingStart = findings.length;
    const manifestRel = `${MODULES_DIR}/${fach}/${fach}.manifest.json`;
    const publicRel = `${MODULES_DIR}/${fach}/public.ts`;
    const serverPublicRel = `${MODULES_DIR}/${fach}/server-public.ts`;
    if (!existsSync(path.join(root, manifestRel))) {
      findings.push(`[naht1] ${manifestRel}: Manifest fehlt (Modul ohne Manifest = FAIL)`);
      continue;
    }
    let manifest;
    try {
      manifest = readJson(path.join(root, manifestRel));
    } catch (error) {
      findings.push(`[naht1] ${manifestRel}: kein gueltiges JSON (${error.message})`);
      continue;
    }
    const schemaErrors = validateAgainstSchema(manifest, schema);
    for (const err of schemaErrors) findings.push(`[naht1] ${manifestRel}: ${err}`);
    if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) continue; // Rest waere Folgefehler
    if (manifest.moduleId !== fach) findings.push(`[naht1] ${manifestRel}: moduleId '${manifest.moduleId}' != Ordnername '${fach}'`);
    if (existsSync(path.join(root, MODULES_DIR, fach, "public"))) {
      findings.push(`[naht1] ${MODULES_DIR}/${fach}/public: Ordner 'public/' verboten — die Fassade ist genau die Datei public.ts`);
    }
    if (!existsSync(path.join(root, publicRel))) {
      findings.push(`[naht1] ${publicRel}: positive Fassade public.ts fehlt`);
    } else {
      const publicSource = readFileSync(path.join(root, publicRel), "utf8");
      const publicAnalysis = analyzeFacadeExports(publicSource, publicRel);
      for (const error of publicAnalysis.errors) {
        findings.push(`[naht1] ${publicRel}: Fassade syntaktisch oder semantisch nicht eindeutig analysierbar (${error})`);
      }
      if (publicAnalysis.hasStarReexport) {
        findings.push(`[naht1] ${publicRel}: 'export * from' verboten — Fassade ist eine explizite Liste (publicExports)`);
      }
      if (publicAnalysis.hasDefault) {
        findings.push(`[naht1] ${publicRel}: Default-Export verboten — Fassade exportiert ausschliesslich explizit benannte, manifestierte Symbole`);
      }
      if (publicAnalysis.hasExportEquals) {
        findings.push(`[naht1] ${publicRel}: 'export =' verboten — ESM-Fassade exportiert ausschliesslich explizit benannte, manifestierte Symbole`);
      }
      const publicViolation = clientFacadeViolation(root, publicRel);
      if (publicViolation) {
        findings.push(`[naht1] ${publicRel}: Client-Fassade ist nicht browser-sicher (${publicViolation})`);
      }
      const facadeExports = new Map([["public", publicAnalysis.symbols]]);
      if (existsSync(path.join(root, serverPublicRel))) {
        const serverPublicSource = readFileSync(path.join(root, serverPublicRel), "utf8");
        const serverPublicAnalysis = analyzeFacadeExports(serverPublicSource, serverPublicRel);
        if (!/^\s*import\s+['"]server-only['"]\s*;/m.test(serverPublicSource)) {
          findings.push(`[naht1] ${serverPublicRel}: Server-Fassade muss direkt 'server-only' importieren`);
        }
        for (const error of serverPublicAnalysis.errors) {
          findings.push(`[naht1] ${serverPublicRel}: Fassade syntaktisch oder semantisch nicht eindeutig analysierbar (${error})`);
        }
        if (serverPublicAnalysis.hasStarReexport) {
          findings.push(`[naht1] ${serverPublicRel}: 'export * from' verboten — Server-Fassade ist eine explizite Liste (publicExports)`);
        }
        if (serverPublicAnalysis.hasDefault) {
          findings.push(`[naht1] ${serverPublicRel}: Default-Export verboten — Server-Fassade exportiert ausschliesslich explizit benannte, manifestierte Symbole`);
        }
        if (serverPublicAnalysis.hasExportEquals) {
          findings.push(`[naht1] ${serverPublicRel}: 'export =' verboten — ESM-Server-Fassade exportiert ausschliesslich explizit benannte, manifestierte Symbole`);
        }
        facadeExports.set("server-public", serverPublicAnalysis.symbols);
      }
      const declaredFacadeExports = new Map([["public", new Set()], ["server-public", new Set()]]);
      const seenManifestExports = new Set();
      for (const entry of asStringArray(manifest.publicExports)) {
        const m = entry.match(/^@\/modules\/([^/#]+)\/(public|server-public)#([A-Za-z_$][\w$]*)$/);
        if (seenManifestExports.has(entry)) findings.push(`[naht1] ${manifestRel}: publicExports '${entry}' ist doppelt`);
        seenManifestExports.add(entry);
        if (!m || m[1] !== fach) {
          findings.push(`[naht1] ${manifestRel}: publicExports '${entry}' muss '@/modules/${fach}/public#Symbol' sein oder '@/modules/${fach}/server-public#Symbol'`);
        } else if (!facadeExports.has(m[2])) {
          findings.push(`[naht1] ${manifestRel}: publicExports '${entry}' verweist auf fehlende Fassade ${m[2]}.ts`);
        } else if (!facadeExports.get(m[2]).has(m[3])) {
          findings.push(`[naht1] ${MODULES_DIR}/${fach}/${m[2]}.ts: exportiert '${m[3]}' nicht, steht aber in publicExports`);
        } else {
          declaredFacadeExports.get(m[2]).add(m[3]);
        }
      }
      for (const [facade, symbols] of facadeExports) {
        for (const symbol of symbols) {
          if (!declaredFacadeExports.get(facade).has(symbol)) {
            findings.push(`[naht1] ${MODULES_DIR}/${fach}/${facade}.ts: exportiert '${symbol}', fehlt aber in publicExports des Manifests`);
          }
        }
      }
    }
    for (const dep of asStringArray(manifest.dependencies)) {
      if (!modules.includes(dep)) findings.push(`[naht1] ${manifestRel}: dependency '${dep}' ist kein Modul unter ${MODULES_DIR}/`);
      if (dep === fach) findings.push(`[naht1] ${manifestRel}: Modul haengt von sich selbst ab`);
    }
    if (findings.length === manifestFindingStart) validModules.add(fach);
    // Ablage (Red-Team P2): jedes Pfadsegment == fach (case-insensitive) unter den
    // Legacy-Eltern, plus Datei <fach>.ts(x) direkt darunter.
    const taktRouteException = 'src/app/api/takt/handler.ts';
    for (const parent of LEGACY_DOMAIN_PARENTS) {
      for (const rel of walk(root, parent, [])) {
        const segments = rel.split("/").slice(parent.split("/").length);
        const dirs = segments.slice(0, -1);
        const file = segments.at(-1) ?? "";
        const dirHit = dirs.find((d) => d.replace(/^[([]|[)\]]$/g, "").toLowerCase() === fach);
        const fileHit = dirs.length === 0 && file.replace(/\.[cm]?[jt]sx?$/, "").toLowerCase() === fach;
        const allowedTaktRoute = fach === 'takt' && rel === taktRouteException &&
          allowedServerFacadeConsumer(rel, readFileSync(path.join(root, rel), 'utf8'));
        if ((dirHit || fileHit) && !allowedTaktRoute && !(parent === "src/app" && gateAppCompositionFile(root, rel, fach, findings))) {
          findings.push(`[naht1] ${rel}: Fach '${fach}' hat ein Modul, darf nicht mehr ausserhalb ${MODULES_DIR}/${fach}/ liegen`);
        }
      }
    }
    manifests.set(fach, manifest);
  }
  // ownsTables eindeutig (Red-Team P1): eine Tabelle gehoert genau EINEM Modul.
  const owners = new Map();
  for (const [fach, manifest] of manifests) {
    for (const t of asStringArray(manifest.ownsTables)) {
      const key = t.toLowerCase();
      if (/^(?:public|private)\.v_/.test(key)) {
        findings.push(`[naht1] ${MODULES_DIR}/${fach}/${fach}.manifest.json: ownsTables '${t}' ist eine View; Views gehoeren ausschliesslich in viewsFunctions`);
      }
      if (owners.has(key)) findings.push(`[naht1] ${MODULES_DIR}/${fach}/${fach}.manifest.json: ownsTables '${t}' gehoert bereits Modul '${owners.get(key)}'`);
      else owners.set(key, fach);
    }
  }
  return { modules, manifests, validModules };
}

// ── Naht 2: Positive Fassade / Tiefimport-Verbot ─────────────────────────────

// tsconfig paths (Red-Team P1): das Gate loest nur "@/" auf. Jeder weitere Alias waere ein
// unsichtbarer Importpfad -> verboten. Erlaubt ist exakt {"@/*": ["./src/*"]}.
function gateTsconfigAliases(root, findings) {
  const tsconfigAbs = path.join(root, "tsconfig.json");
  if (!existsSync(tsconfigAbs)) return;
  let paths;
  try {
    paths = readJson(tsconfigAbs)?.compilerOptions?.paths ?? {};
  } catch {
    findings.push("[naht2] tsconfig.json: kein gueltiges JSON");
    return;
  }
  for (const [alias, targets] of Object.entries(paths)) {
    const ok = alias === "@/*" && Array.isArray(targets) && targets.length === 1 && /^\.\/src\/\*$/.test(targets[0]);
    if (!ok) findings.push(`[naht2] tsconfig.json: paths '${alias}' -> ${JSON.stringify(targets)} — nur "@/*": ["./src/*"] erlaubt (Gate loest nur @/ auf)`);
  }
}

function gateImports(root, findings) {
  gateTsconfigAliases(root, findings);
  for (const file of listCodeFiles(root, "src", findings)) {
    const source = readFileSync(path.join(root, file), "utf8");
    if(file===TODAY_PROJECTOR_FILE&&!validTodayProjectorComposition(source))findings.push(`[naht2] ${file}: E2-Projektor muss server-only bleiben, nur Lesefassaden konsumieren und genau die drei freigegebenen Exporte besitzen`);
    const importer = moduleOf(file);
    for (const { spec, index } of importSources(source)) {
      const target = resolveSpec(file, spec);
      if (!target) continue;
      const targetModule = moduleOf(target);
      if (!targetModule) continue;
      const where = `${file}:${lineOf(source, index)}`;
      if (targetModule === importer) {
        if (spec.startsWith("@/")) findings.push(`[naht2] ${where}: Import im eigenen Modul muss relativ sein, nicht '${spec}'`);
        continue;
      }
      if (target === `${MODULES_DIR}/${targetModule}/public`) continue;
      if (target === `${MODULES_DIR}/${targetModule}/server-public`) {
        if (isReexportReference(source, index)) {
          findings.push(`[naht2] ${where}: Server-Fassade '${spec}' darf nicht re-exportiert werden`);
        } else if (!allowedServerFacadeConsumer(file, source)) {
          findings.push(`[naht2] ${where}: Server-Fassade '${spec}' darf nur eine 'use server'-App-Action oder ein Real-DB-Integrationstest konsumieren`);
        }
        continue;
      }
      if (target !== `${MODULES_DIR}/${targetModule}/public`) {
        findings.push(`[naht2] ${where}: Tiefimport '${spec}' — Fremdmodul '${targetModule}' nur ueber @/modules/${targetModule}/public`);
      }
    }
  }
}

// ── Naht 4: Cross-Modul-Fakten nur ueber v_*-Views ───────────────────────────

// Roh-SQL: schema-qualifiziert, optional mit "-Quoting. Supabase-Client: .from('tabelle')
// zaehlt als public.tabelle. Bewusst NICHT erfasst (Design-Grenze, in ARCHITEKTUR §2
// dokumentiert): unqualifizierte Tabellennamen, Drizzle-Tabellenobjekte, interpolierte Namen.
const SQL_TABLE_REF = /\b(?:from|join|into|update|table|only|truncate)\s+"?(public|private)"?\."?([a-z_][a-z0-9_]*)"?/gi;
const SUPABASE_FROM = /(?<!storage)\.from\s*\(\s*['"`]([a-z_][a-z0-9_]*)['"`]\s*\)/gi; // storage.from(bucket) ist keine Tabelle

function tableRefs(source) {
  const refs = [];
  for (const m of source.matchAll(SQL_TABLE_REF)) {
    const afterReference = source.slice((m.index ?? 0) + m[0].length);
    refs.push({
      ref: `${m[1]}.${m[2]}`.toLowerCase(),
      index: m.index,
      functionCall: /^(?:from|join)\b/i.test(m[0]) && /^\s*\(/.test(afterReference),
    });
  }
  for (const m of source.matchAll(SUPABASE_FROM)) {
    refs.push({ ref: `public.${m[1]}`.toLowerCase(), index: m.index, functionCall: false });
  }
  return refs;
}

function sqlDdlText(source) {
  // Einzig SQL außerhalb von Kommentaren und Literalen kann eine Sicht anlegen.
  const ignored = /--[^\r\n]*|\/\*|[Ee]'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:[^"]|"")*"|(\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$)[\s\S]*?\1/g;
  const blockMarkers = /\/\*|\*\//g;
  let result = "";
  let start = 0;
  for (let token = ignored.exec(source); token; token = ignored.exec(source)) {
    if (token[0] === "/*") {
      let depth = 1;
      blockMarkers.lastIndex = ignored.lastIndex;
      while (depth > 0) {
        const marker = blockMarkers.exec(source);
        if (!marker) break;
        depth += marker[0] === "/*" ? 1 : -1;
      }
      ignored.lastIndex = depth === 0 ? blockMarkers.lastIndex : source.length;
    }
    result += source.slice(start, token.index) + " ";
    start = ignored.lastIndex;
  }
  return result + source.slice(start);
}

// B6-K: nur belegte vollständige Abfragen in den freigegebenen Dateien.
// Beim Schreiber gehört der SQL-Ausdruck für den Transaktionsmandanten zur Prüfsumme.
const metallkursWriter = 'src/modules/metallkurs/server/schreiben.ts';
const metallkursSqlStatements = new Map([
  ['src/modules/metallkurs/server/lesen.ts', {
    'public.metallkurse': ['ffca605663a79568e02ee74cd440d76d4a418bb2ecdcd4491824929a949b2bf0'],
  }],
  [metallkursWriter, {
    'public.metallkurse': [
      '22a10740cb64f1f084e5e9b1249a4ccc2ffe0e355aa60c5e3d97b9679b10522d', // Originalkurse einfügen
      '189b0b6b176fc4146c4d80818b951bc8b8755c9700bdc7b4b6484a546ef3b267', // Wiederholung am Original erkennen
      'e215955cb0c2c45a31e852d67dda64c2a355fc377318cfbf3a2dec0c87ae5ccd', // vorhandenen Handkurs lesen
    ],
    'public.events': [
      '8b7d04a3b7174807cdc05d37b903837fc6f0fe391cd906d59f7401768d7089c1', // Monatsabrufe zählen
      '4d6dbd65306f73559882f73f9a8d0dce4e26c1d34d771125dbcaa198e33f5d0f', // abgeschlossenen Abruf lesen
      '8a7d27454463fe7df6dcddfd38b68ea92d4a5d3f007664f2f5ccdc884899d56f', // offenen Abruf anlegen
      'b3c4fce1bf84fbc23fa5a1a5c73b729486f833a2f35d7f3c366d8c70600fc78a', // genau diesen offenen Abruf abschließen
      '0d30f4a79252d16c1227e47e3dc840b3a4430144ff556983fb7fb7d1f9585c63', // fehlenden Zugang belegen
    ],
  }],
  ['src/modules/metallkurs/server/__tests__/lesen.integration.test.ts', {
    'public.metallkurse': ['22fd115547175774fec6b8cf7455d16d669e3edc11174f2fe8a46c28df61ac63'],
  }],
  ['src/modules/metallkurs/server/__tests__/schreiben.integration.test.ts', {
    'public.metallkurse': ['f5b18e8d7487be64cb9b032a66a31fdc559cbb914234e1109f8537b08ea8c6a0'],
  }],
]);

function sqlTaggedTemplate(node) {
  return node && ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === 'sql'
    ? node.template : undefined;
}

function normalizedSqlTemplate(tree, template) {
  return tree.text.slice(template.getStart(tree) + 1, template.end - 1).replace(/\s+/gu, ' ').trim();
}

function metallkursTenantTemplate(tree) {
  // Außer SQL-Einbettungen ist nur eine Modulkonstante erlaubt. Keine lokale Überschattung.
  const bindings = [];
  function collect(node) {
    if (ts.isIdentifier(node) && node.text === 'mandantVergleich' &&
        !(ts.isTemplateSpan(node.parent) && node.parent.expression === node)) {
      bindings.push(node);
    }
    ts.forEachChild(node, collect);
  }
  collect(tree);
  if (bindings.length !== 1) return undefined;
  const [binding] = bindings;
  const declaration = binding.parent;
  if (!ts.isVariableDeclaration(declaration) || declaration.name !== binding) return undefined;
  const list = declaration.parent;
  if (!ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const) ||
      !ts.isVariableStatement(list.parent) || list.parent.parent !== tree) return undefined;
  return sqlTaggedTemplate(declaration.initializer);
}

function allowedMetallkursTableRef(file, source, reference) {
  const allowed = metallkursSqlStatements.get(file)?.[reference.ref];
  if (!allowed || reference.functionCall) return false;

  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  function findTemplate(node) {
    if (reference.index < node.getFullStart() || reference.index >= node.end) return undefined;
    const template = sqlTaggedTemplate(node);
    if (template && reference.index > template.getStart(tree)) return template;
    return ts.forEachChild(node, findTemplate);
  }

  const template = findTemplate(tree);
  if (!template) return false;
  const hash = createHash('sha256').update(normalizedSqlTemplate(tree, template));
  if (file === metallkursWriter) {
    const tenantTemplate = metallkursTenantTemplate(tree);
    if (!tenantTemplate) return false;
    hash.update('\n').update(normalizedSqlTemplate(tree, tenantTemplate));
  }
  return allowed.includes(hash.digest('hex'));
}

function gateData(root, findings, manifests) {
  const declaredPublicViews = new Set();
  const privateRelationOwners = new Map();
  // Der Name einer privaten Sicht muss nicht mit v_ beginnen. Ihr DDL-Beleg
  // verhindert zugleich, dass eine Basistabelle über viewsFunctions getarnt wird.
  const privateSqlViews = new Set();
  for (const file of listFiles(root, "supabase/migrations", new Set([".sql"]))) {
    const sql = readFileSync(path.join(root, file), "utf8");
    for (const match of sqlDdlText(sql).matchAll(/\bCREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+(private\.[a-z][a-z0-9_]*)\b/gi)) {
      privateSqlViews.add(match[1].toLowerCase());
    }
  }
  for (const [fach, manifest] of manifests) {
    for (const value of asStringArray(manifest.viewsFunctions)) {
      const ref = value.toLowerCase();
      if (/^public\.v_/.test(ref)) declaredPublicViews.add(ref);
      if (/^private\./.test(ref)) {
        const owners = privateRelationOwners.get(ref) ?? new Set();
        owners.add(fach);
        privateRelationOwners.set(ref, owners);
      }
    }
  }
  for (const [ref, owners] of privateRelationOwners) {
    if (owners.size > 1) {
      findings.push(`[naht4] private Relation '${ref}' ist in mehreren Modulen deklariert (${[...owners].sort().join(", ")}) - Eigentum ist nicht eindeutig`);
    }
  }
  for (const [fach, manifest] of manifests) {
    const owned = new Set(asStringArray(manifest.ownsTables).map((t) => t.toLowerCase()));
    for (const file of listFiles(root, `${MODULES_DIR}/${fach}`, SQL_EXTENSIONS)) {
      const source = readFileSync(path.join(root, file), "utf8");
      for (const m of tableRefs(source)) {
        const ref = m.ref;
        if (owned.has(ref) && !m.functionCall) continue;
        if (allowedMetallkursTableRef(file, source, m)) continue;
        if (/^public\.v_/.test(ref)) {
          if (!declaredPublicViews.has(ref)) findings.push(`[naht4] ${file}:${lineOf(source, m.index)}: View '${ref}' ist in keinem Manifest (viewsFunctions) deklariert`);
          continue;
        }
        const isPrivateView = /^private\.v_/.test(ref) && !m.functionCall ||
          privateSqlViews.has(ref) && !m.functionCall;
        const isPrivateFunction = /^private\./.test(ref) && m.functionCall;
        if (isPrivateView || isPrivateFunction) {
          const owners = privateRelationOwners.get(ref);
          if (!owners?.has(fach) || owners.size !== 1) {
            const ownerText = owners?.size ? [...owners].sort().join(", ") : "kein Modul";
            const kind = isPrivateView ? "View" : "Funktion";
            findings.push(`[naht4] ${file}:${lineOf(source, m.index)}: private ${kind} '${ref}' gehoert ${ownerText}; private Views/Funktionen sind keine Cross-Modul-Naht`);
          }
          continue;
        }
        findings.push(`[naht4] ${file}:${lineOf(source, m.index)}: Tabelle '${ref}' gehoert nicht zu Modul '${fach}' (ownsTables) — Fremdfakten nur ueber public.v_*`);
      }
    }
  }
}

// ── Naht 5: UI-Vertrag (verworfene Bausteine/Texte), shrink-only Baseline ────

export function uiContractHits(root) {
  const hits = new Map();
  const identRe = new RegExp(`\\b(${FORBIDDEN_UI_IDENTIFIERS.join("|")})\\b`, "g");
  for (const file of listCodeFiles(root, "src")) {
    const source = readFileSync(path.join(root, file), "utf8");
    const list = [];
    for (const m of source.matchAll(identRe)) list.push(`${lineOf(source, m.index)}: Baustein '${m[1]}'`);
    for (const text of FORBIDDEN_UI_TEXTS) {
      let i = source.indexOf(text);
      while (i !== -1) {
        list.push(`${lineOf(source, i)}: Text '${text}'`);
        i = source.indexOf(text, i + text.length);
      }
    }
    if (list.length > 0) hits.set(file, list);
  }
  return hits;
}

function gateUi(root, findings, baseline, baseBaseline) {
  const hits = uiContractHits(root);
  const allowed = new Set(baseline.uiContract?.allowedLegacyFiles ?? []);
  for (const [file, list] of hits) {
    if (allowed.has(file)) continue;
    for (const entry of list) findings.push(`[naht5] ${file}:${entry} — verworfen laut 00_UI_REFERENZ_KANONISCH.md (Stationsband/Transport-Home)`);
  }
  for (const file of allowed) {
    if (!hits.has(file)) findings.push(`[naht5] ${BASELINE_PATH}: '${file}' hat keine Treffer mehr — aus allowedLegacyFiles entfernen (shrink-only)`);
  }
  if (baseBaseline) {
    const baseAllowed = new Set(baseBaseline.uiContract?.allowedLegacyFiles ?? []);
    for (const file of allowed) {
      if (!baseAllowed.has(file)) findings.push(`[naht5] ${BASELINE_PATH}: '${file}' neu in allowedLegacyFiles — Baseline darf nur schrumpfen`);
    }
  }
}

// ── Naht 6: AGENTS.md verweist auf die Bauanleitung ──────────────────────────

function gateAgents(root, findings) {
  const agents = path.join(root, "AGENTS.md");
  if (!existsSync(agents)) return findings.push("[naht6] AGENTS.md fehlt");
  if (!readFileSync(agents, "utf8").includes(AGENTS_REQUIRED_REFERENCE)) {
    findings.push(`[naht6] AGENTS.md: Verweis auf ${AGENTS_REQUIRED_REFERENCE} fehlt`);
  }
}

// â”€â”€ Naht 7: KR-00G Referenzimporte bleiben exakt source-gelockt â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function parseKr00gLockedTargets(source, findings) {
  const targets = new Set();
  for (const line of source.split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    const target = cells[1];
    if (!target?.startsWith("docs/")) continue;
    if (targets.has(target)) findings.push(`[naht7] ${KR00G_SOURCE_LOCK_PATH}: doppeltes Repo-Ziel '${target}'`);
    targets.add(target);
  }
  return targets;
}

function gitAttributePatternRegex(pattern) {
  if (typeof pattern !== "string" || pattern.length === 0 || pattern.endsWith("/")) return null;
  let normalized = pattern.startsWith("/") ? pattern.slice(1) : pattern;
  const anchored = normalized.includes("/");
  let source = anchored ? "^" : "(?:^|/)";

  for (let index = 0; index < normalized.length; index++) {
    const char = normalized[index];
    if (char === "\\") {
      if (index + 1 >= normalized.length) return null;
      source += normalized[++index].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      continue;
    }
    if (char === "*") {
      if (normalized[index + 1] === "*") {
        const atSegmentStart = index === 0 || normalized[index - 1] === "/";
        const followedBySlash = normalized[index + 2] === "/";
        if (atSegmentStart && followedBySlash) {
          source += "(?:.*/)?";
          index += 2;
        } else {
          source += ".*";
          index += 1;
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (char === "?") {
      source += "[^/]";
      continue;
    }
    if (char === "[") {
      const end = normalized.indexOf("]", index + 1);
      if (end === -1) return null;
      let content = normalized.slice(index + 1, end);
      if (content.startsWith("!")) content = `^${content.slice(1)}`;
      source += `[${content.replaceAll("\\", "\\\\")}]`;
      index = end;
      continue;
    }
    source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${source}$`);
}

function parseGitAttributeLine(trimmed) {
  if (!trimmed.startsWith('"')) {
    const [pattern, ...attributes] = trimmed.split(/\s+/);
    return { pattern, attributes, valid: Boolean(pattern) };
  }
  let end = 1;
  while (end < trimmed.length) {
    if (trimmed[end] === '"' && trimmed[end - 1] !== "\\") break;
    end++;
  }
  if (end >= trimmed.length) return { pattern: "", attributes: [], valid: false };
  try {
    const pattern = JSON.parse(trimmed.slice(0, end + 1));
    const attributes = trimmed.slice(end + 1).trim().split(/\s+/).filter(Boolean);
    return { pattern, attributes, valid: typeof pattern === "string" };
  } catch {
    return { pattern: "", attributes: [], valid: false };
  }
}

function gateKr00gReferenceAttributes(root, findings) {
  // Die aktivierte Live-Linie ersetzt den alten Import-Lock durch physische
  // Archivisolation. Der Legacy-Zweig darunter bleibt nur fuer historische
  // Testfixtures ohne Liveplan erhalten und kann im Produkt-Repository nicht greifen.
  if (existsSync(path.join(root, LIVE_PLAN_PATH))) {
    const activeLegacyFiles = walk(root, "docs/module", [], new Set(), findings, new Set([".git"]));
    for (const file of activeLegacyFiles) findings.push(`[naht7] ${file}: Altquelle im aktiven docs/module-Baum`);
    const archiveFiles = walk(root, LEGACY_ARCHIVE_ROOT, [], new Set(), findings, new Set([".git"]));
    if (archiveFiles.length < LEGACY_ARCHIVE_MIN_FILES) {
      findings.push(`[naht7] ${LEGACY_ARCHIVE_ROOT}: ${archiveFiles.length} Dateien, mindestens ${LEGACY_ARCHIVE_MIN_FILES} erwartet`);
    }
    const attributesAbs = path.join(root, ".gitattributes");
    if (!existsSync(attributesAbs)) {
      findings.push("[naht7] .gitattributes fehlt");
      return;
    }
    const lines = readFileSync(attributesAbs, "utf8").split(/\r?\n/);
    const archiveCount = lines.filter((line) => line === LEGACY_ARCHIVE_ATTRIBUTE_LINE).length;
    if (archiveCount !== 1) {
      findings.push(`[naht7] .gitattributes: '${LEGACY_ARCHIVE_ATTRIBUTE_LINE}' exakt einmal erwartet, gefunden ${archiveCount}`);
    }
    for (const forbidden of KR00G_REFERENCE_ATTRIBUTE_LINES) {
      if (lines.includes(forbidden)) findings.push(`[naht7] .gitattributes: alte aktive Ausnahme bleibt: '${forbidden}'`);
    }
    return;
  }
  const lockAbs = path.join(root, KR00G_SOURCE_LOCK_PATH);
  const attributesAbs = path.join(root, ".gitattributes");
  const attributes = existsSync(attributesAbs) ? readFileSync(attributesAbs, "utf8") : "";
  const hasKr00gAttribute = KR00G_REFERENCE_ATTRIBUTE_LINES.some((line) => attributes.split(/\r?\n/).includes(line));

  // Vor KR-00G existieren weder Source-Lock noch Ausnahme. Sobald eine Seite
  // vorhanden ist, ist der Vertrag beidseitig und fail-closed.
  if (!existsSync(lockAbs) && !hasKr00gAttribute) return;
  if (!existsSync(lockAbs)) {
    findings.push(`[naht7] ${KR00G_SOURCE_LOCK_PATH}: fehlt trotz KR-00G-Attributausnahme`);
    return;
  }
  if (!existsSync(attributesAbs)) {
    findings.push("[naht7] .gitattributes: fehlt trotz KR-00G-Source-Lock");
    return;
  }

  const lockedTargets = parseKr00gLockedTargets(readFileSync(lockAbs, "utf8"), findings);
  const moduleTargets = new Set([...lockedTargets].filter((target) => target.startsWith("docs/module/")));
  const projectTargets = new Set([...lockedTargets].filter((target) => target.startsWith("docs/project/")));
  if (lockedTargets.size !== KR00G_EXPECTED_SOURCE_COUNT) {
    findings.push(`[naht7] ${KR00G_SOURCE_LOCK_PATH}: ${lockedTargets.size} eindeutige Ziele, erwartet ${KR00G_EXPECTED_SOURCE_COUNT}`);
  }
  if (moduleTargets.size !== KR00G_EXPECTED_MODULE_COUNT) {
    findings.push(`[naht7] ${KR00G_SOURCE_LOCK_PATH}: ${moduleTargets.size} docs/module-Ziele, erwartet ${KR00G_EXPECTED_MODULE_COUNT}`);
  }

  const expectedProjectTargets = new Set(KR00G_REFERENCE_ATTRIBUTE_LINES.slice(1).map((line) => line.split(" ")[0]));
  for (const target of expectedProjectTargets) {
    if (!projectTargets.has(target)) findings.push(`[naht7] ${KR00G_SOURCE_LOCK_PATH}: Attributziel '${target}' ist nicht source-gelockt`);
  }
  for (const target of projectTargets) {
    if (!expectedProjectTargets.has(target)) findings.push(`[naht7] ${KR00G_SOURCE_LOCK_PATH}: unerwartetes docs/project-Ziel '${target}'`);
  }

  const attributeLines = attributes.split(/\r?\n/);
  const approvedAttributeLines = new Set(KR00G_REFERENCE_ATTRIBUTE_LINES);
  for (const expected of KR00G_REFERENCE_ATTRIBUTE_LINES) {
    const count = attributeLines.filter((line) => line === expected).length;
    if (count !== 1) findings.push(`[naht7] .gitattributes: '${expected}' exakt einmal erwartet, gefunden ${count}`);
  }
  for (const line of attributeLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || approvedAttributeLines.has(trimmed)) continue;
    const parsed = parseGitAttributeLine(trimmed);
    const removesTextHandling = parsed.attributes.some((attribute) =>
      ["-text", "-whitespace", "text=false"].includes(attribute),
    );
    if (!removesTextHandling) continue;
    const matcher = parsed.valid ? gitAttributePatternRegex(parsed.pattern) : null;
    if (!matcher) {
      findings.push(`[naht7] .gitattributes: nicht pruefbare KR-00G-Attributregel '${trimmed}'`);
      continue;
    }
    if ([...lockedTargets].some((target) => matcher.test(target))) {
      findings.push(`[naht7] .gitattributes: nicht genehmigte breitere KR-00G-Attributregel '${trimmed}'`);
    }
  }

  // Unter dem Importpfad darf auch ein spaeter angelegtes Verzeichnis namens
  // node_modules nicht unsichtbar werden. Nur .git bleibt als Repo-Metadaten ausgenommen.
  const moduleFiles = new Set(walk(root, "docs/module", [], new Set(), findings, new Set([".git"])));
  for (const file of moduleFiles) {
    if (!moduleTargets.has(file)) findings.push(`[naht7] ${file}: von docs/module/** erfasst, aber nicht im KR-00G-Source-Lock`);
  }
  for (const target of moduleTargets) {
    if (!moduleFiles.has(target)) findings.push(`[naht7] ${target}: source-gelockter KR-00G-Import fehlt`);
  }
  for (const target of projectTargets) {
    if (!existsSync(path.join(root, target))) findings.push(`[naht7] ${target}: source-gelockter KR-00G-Projektimport fehlt`);
  }
}

// ── Orchestrierung ───────────────────────────────────────────────────────────

function readBaseline(absPath, findings) {
  const empty = { uiContract: { allowedLegacyFiles: [] } };
  if (!existsSync(absPath)) return empty;
  try {
    const parsed = readJson(absPath);
    const files = parsed?.uiContract?.allowedLegacyFiles;
    if (!Array.isArray(files) || files.some((f) => typeof f !== "string")) {
      findings.push(`[naht5] ${toPosix(absPath)}: uiContract.allowedLegacyFiles muss ein String-Array sein`);
      return empty;
    }
    return parsed;
  } catch (error) {
    findings.push(`[naht5] ${toPosix(absPath)}: kein gueltiges JSON (${error.message})`);
    return empty;
  }
}

/**
 * @param {string} root
 * @param {{ baseBaselinePath?: string | null, schemaPath?: string | null }} [options]
 * @returns {{ ok: boolean, findings: string[] }}
 */
export function runModuleGates(root, { baseBaselinePath = null, schemaPath = null } = {}) {
  const findings = [];
  const baseline = readBaseline(path.join(root, BASELINE_PATH), findings);
  const baseBaseline = baseBaselinePath ? readBaseline(baseBaselinePath, findings) : null;
  const { manifests, validModules } = gateManifests(root, findings, schemaPath);
  gateAppAdapters(root, findings, validModules);
  gateAppEntrypoints(root, findings, validModules, baseline, baseBaseline);
  gateImports(root, findings);
  gateData(root, findings, manifests);
  gateUi(root, findings, baseline, baseBaseline);
  gateAgents(root, findings);
  gateKr00gReferenceAttributes(root, findings);
  if (existsSync(path.join(root, "quality/authoritative-sources.json"))) {
    for (const finding of checkAuthorityRepository(root)) findings.push(`[authority] ${finding}`);
  } else if (existsSync(path.join(root, "package.json"))) {
    findings.push("[authority] AUTHORITY_CONFIG_PATH_MISSING:quality/authoritative-sources.json");
  }
  return { ok: findings.length === 0, findings: findings.sort() };
}

export function writeBaseline(root) {
  const files = [...uiContractHits(root).keys()].sort();
  const baselinePath = path.join(root, BASELINE_PATH);
  const existing = existsSync(baselinePath) ? readJson(baselinePath) : {};
  const baseline = {
    ...existing,
    $comment: "S1 Naht 5 (UI-Vertrag): Altlasten mit verworfenen Stationsband-/Transport-Home-Bausteinen. Shrink-only; S4 leert die Liste. Nur ueber 'npm run quality:module-gates:update' + Review aendern.",
    uiContract: { allowedLegacyFiles: files },
  };
  mkdirSync(path.dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
  return files;
}

function parseArgs(argv) {
  const opts = { root: process.cwd(), baseBaselinePath: null, schemaPath: null, update: false, bootstrapEntrypoints: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--root") opts.root = path.resolve(argv[++i]);
    else if (argv[i] === "--base-baseline") opts.baseBaselinePath = path.resolve(argv[++i]);
    else if (argv[i] === "--schema") opts.schemaPath = path.resolve(argv[++i]);
    else if (argv[i] === "--update") opts.update = true;
    else if (argv[i] === "--bootstrap-entrypoints") opts.bootstrapEntrypoints = true;
    else throw new Error(`Unbekanntes Argument: ${argv[i]}`);
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.update && opts.bootstrapEntrypoints) throw new Error("--update und --bootstrap-entrypoints duerfen nicht kombiniert werden");
  if (opts.bootstrapEntrypoints) {
    const entries = bootstrapEntrypointBaseline(opts.root);
    console.log(`module-gates: EntryPoint-Bootstrap geschrieben (${entries.length} hashgebundene Altdateien).`);
  }
  if (opts.update) {
    const files = writeBaseline(opts.root);
    console.log(`module-gates: Baseline geschrieben (${files.length} Altlast-Dateien).`);
  }
  const result = runModuleGates(opts.root, { baseBaselinePath: opts.baseBaselinePath, schemaPath: opts.schemaPath });
  if (result.ok) {
    console.log("module-gates: alle Naehte halten (Manifest, Fassade, v_*-Daten, UI-Vertrag, AGENTS, Altquellen-Archiv, Authority).");
  } else {
    console.error(`module-gates: ${result.findings.length} Verstoss/Verstoesse`);
    for (const f of result.findings) console.error("  " + f);
    process.exitCode = 1;
  }
}
