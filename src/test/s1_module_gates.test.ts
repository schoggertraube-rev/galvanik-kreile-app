// @vitest-environment node
//
// S1 Beweis: jede Naht aus ARCHITEKTUR_MODULE_PATH1.md §2/§5 wird bei Verstoss ROT.
// Die Fixtures sind Mini-Repos in einem Temp-Ordner; das echte Schema wird 1:1 kopiert,
// damit die Pruefung gegen den realen Vertrag laeuft und nicht gegen eine Kopie.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BASELINE_PATH,
  LEGACY_ARCHIVE_ATTRIBUTE_LINE,
  LEGACY_ARCHIVE_MIN_FILES,
  LEGACY_ARCHIVE_ROOT,
  KR00G_EXPECTED_MODULE_COUNT,
  KR00G_REFERENCE_ATTRIBUTE_LINES,
  KR00G_SOURCE_LOCK_PATH,
  SCHEMA_PATH,
  bootstrapEntrypointBaseline,
  collectUnownedEntrypoints,
  exportedSymbols,
  resolveSpec,
  runModuleGates,
  validateAgainstSchema,
  validTodayProjectorComposition,
  allowedServerFacadeConsumer,
  writeBaseline,
} from "../../scripts/quality/check-module-gates.mjs";

const REAL_SCHEMA = readFileSync(path.resolve(process.cwd(), SCHEMA_PATH), "utf8");
// Verworfene Bausteine/Texte werden zusammengesetzt, damit DIESE Datei den Naht-5-Scan
// des echten Repos nicht selbst ausloest.
const NAV = ["Warendurchlauf", "StationNav"].join("");
const STRIP = ["Workflow", "Strip"].join("");
const BAR = ["TopWorkflow", "Bar"].join("");
const TOGGLE = ["Theme", "Toggle"].join("");
const OPEN_TEXT = ["Station", "öffnen"].join(" ");
const IMP = ["im", "port"].join("");
const EXP = ["ex", "port"].join("");
const MOCK = ["vi.", "mock"].join("");
const temps: string[] = [];
type EntrypointBaselineEntry = { path: string; sha256: string };

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "s1-gates-"));
  temps.push(root);
  const all: Record<string, string> = {
    [SCHEMA_PATH]: REAL_SCHEMA,
    "AGENTS.md": "Bauanleitung: docs/project/linie/ARCHITEKTUR_MODULE_PATH1.md\n",
    ...files,
  };
  for (const [rel, content] of Object.entries(all)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return root;
}

function manifest(id: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ moduleId: id, version: "1.0.0", owner: "kreile", publicExports: [], ...extra });
}

const goodModule = {
  "src/modules/orders/orders.manifest.json": manifest("orders", {
    publicExports: ["@/modules/orders/public#readOrder"],
    ownsTables: ["public.orders"],
    viewsFunctions: ["public.v_order_facts"],
  }),
  "src/modules/orders/public.ts": 'export { readOrder } from "./server/readOrder";\n',
  "src/modules/orders/server/readOrder.ts": "export const readOrder = () => sql`select id from public.orders`;\n",
};

const goodWerkstattModule = {
  "src/modules/werkstatt/werkstatt.manifest.json": manifest("werkstatt", {
    publicExports: ["@/modules/werkstatt/public#WerkstattView"],
  }),
  "src/modules/werkstatt/public.ts": 'export { WerkstattView } from "./ui/WerkstattView";\n',
  "src/modules/werkstatt/ui/WerkstattView.tsx": "export const WerkstattView = () => null;\n",
};

afterEach(() => {
  for (const t of temps.splice(0)) rmSync(t, { recursive: true, force: true });
});

describe('S38b-0 Takt-Fassaden', () => {
  it('erlaubt den benannten Logging-Job in der Sammelstelle', () => {
    expect(allowedServerFacadeConsumer('src/modules/takt/jobs.ts',
      `${IMP} { taktJobs as loggingTaktJobs } from "@/modules/logging/server-public";`))
      .toBe(true);
  });

  it('weist dynamische Fundament-Fassaden in der Sammelstelle ab', () => {
    expect(allowedServerFacadeConsumer('src/modules/takt/jobs.ts',
      'const facade = await import("@/modules' + '/fundament/server-public");')).toBe(false);
    expect(allowedServerFacadeConsumer('src/modules/takt/jobs.ts',
      'const facade = await import(`@/modules' + '/fundament/server-public`);')).toBe(false);
  });

  it('weist require der Takt-Fassade in der Route ab', () => {
    expect(allowedServerFacadeConsumer('src/app/api/takt/handler.ts',
      'const facade = require("@/modules' + '/takt/server-public");')).toBe(false);
  });

  it('behält den statisch benannten Takt-Job als erlaubten Import', () => {
    expect(allowedServerFacadeConsumer('src/modules/takt/jobs.ts',
      `${IMP} { taktJobs } from "@/modules/logging/server-public";`)).toBe(true);
  });

  it('weist einen fachfremden Logging-Leser in der Sammelstelle ab', () => {
    expect(allowedServerFacadeConsumer('src/modules/takt/jobs.ts',
      `${IMP} { readLog } from "@/modules/logging/server-public";`))
      .toBe(false);
  });

  it('erlaubt der Takt-Route nur die Takt-Fassade', () => {
    expect(allowedServerFacadeConsumer('src/app/api/takt/handler.ts',
      `${IMP} { fuehreTaktAus } from "@/modules/takt/server-public";`))
      .toBe(true);
    expect(allowedServerFacadeConsumer('src/app/api/takt/handler.ts',
      `${IMP} { readLog } from "@/modules/logging/server-public";`))
      .toBe(false);
  });
});

function findingsOf(root: string, opts?: { baseBaselinePath?: string }): string[] {
  return runModuleGates(root, opts).findings;
}

function bootstrapMission(expectedCount: number): string {
  return [
    "active_package: PATH1_ENTRYPOINT_BASELINE_BOOTSTRAP",
    "entrypoint_baseline_bootstrap_status: OWNER_APPROVED_ONE_TIME",
    `entrypoint_baseline_expected_count: ${expectedCount}`,
    "",
  ].join("\n");
}

function seedLegacyEntrypoint(files: Record<string, string> = {}): string {
  const root = repo({
    ...goodModule,
    "missions/F1_ORDER_TO_CASH_PILOT_001.yml": bootstrapMission(1),
    [BASELINE_PATH]: JSON.stringify({ uiContract: { allowedLegacyFiles: [] } }),
    "src/app/unowned/page.tsx": "export default function Page(){ return null; }\n",
    ...files,
  });
  bootstrapEntrypointBaseline(root);
  return root;
}

function kr00gReferenceFixture(): Record<string, string> {
  const files: Record<string, string> = {};
  const rows: string[] = [];
  const hash = "A".repeat(64);
  for (let i = 0; i < KR00G_EXPECTED_MODULE_COUNT; i++) {
    const target = `docs/module/reference-${String(i).padStart(3, "0")}.md`;
    files[target] = `reference ${i}\n`;
    rows.push(`| source-${i}.md | ${target} | ${hash} | ${hash} | ${hash} | NONE |`);
  }
  for (const line of KR00G_REFERENCE_ATTRIBUTE_LINES.slice(1)) {
    const target = line.split(" ")[0];
    files[target] = `project reference ${target}\n`;
    rows.push(`| source-${path.basename(target)} | ${target} | ${hash} | ${hash} | ${hash} | NONE |`);
  }
  files[KR00G_SOURCE_LOCK_PATH] = [
    "# KR-00G Source Locks",
    "",
    "| Quelle | Repo-Ziel | Source SHA256 | Normalized Body SHA256 | Imported SHA256 | Normalisierung |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
  ].join("\n");
  files[".gitattributes"] = `${KR00G_REFERENCE_ATTRIBUTE_LINES.join("\n")}\n`;
  return files;
}

function liveArchiveFixture(): Record<string, string> {
  const files: Record<string, string> = {
    "docs/delivery/KREILE_LIVE_PLAN_V1.json": "{}\n",
    ".gitattributes": `${LEGACY_ARCHIVE_ATTRIBUTE_LINE}\n`,
  };
  for (let index = 0; index < LEGACY_ARCHIVE_MIN_FILES; index++) {
    files[`${LEGACY_ARCHIVE_ROOT}/fixture-${String(index).padStart(3, "0")}.md`] = `archive ${index}\n`;
  }
  return files;
}

describe("S1 Naht 1 — Manifest je Modul + Ablage", () => {
  it('erlaubt nur der benannten Takt-Route den engen serverseitigen Modulzugriff', () => {
    const taktFacade = ['@/modules','takt','server-public'].join('/');
    const loggingFacade = ['@/modules','logging','server-public'].join('/');
    const taktModule = {
      'src/modules/takt/takt.manifest.json': manifest('takt', {
        publicExports: ['@/modules/takt/server-public#fuehreTaktAus'],
      }),
      'src/modules/takt/public.ts': 'export type TaktWert = string;\n',
      'src/modules/takt/server-public.ts': 'export {fuehreTaktAus} from "./server/runner";\n',
      'src/modules/takt/server/runner.ts': 'export const fuehreTaktAus = async () => true;\n',
    };
    const valid = repo({...taktModule,
      'src/app/api/takt/handler.ts': `${IMP} {fuehreTaktAus} from "${taktFacade}";\nexport const GET = fuehreTaktAus;\n`,
    });
    expect(findingsOf(valid).filter(value=>value.includes("Fach 'takt' hat ein Modul"))).toEqual([]);
    const otherFile = repo({...taktModule,
      'src/app/api/takt/hilfe.ts': `${IMP} {fuehreTaktAus} from "${taktFacade}";\nexport const GET = fuehreTaktAus;\n`,
    });
    expect(findingsOf(otherFile)).toContainEqual(expect.stringContaining("[naht1] src/app/api/takt/hilfe.ts: Fach 'takt' hat ein Modul"));
    const otherFacade = repo({...taktModule,
      'src/app/api/takt/handler.ts': `${IMP} {taktJobs} from "${loggingFacade}";\nexport const GET = taktJobs;\n`,
    });
    expect(findingsOf(otherFacade)).toContainEqual(expect.stringContaining("[naht1] src/app/api/takt/handler.ts: Fach 'takt' hat ein Modul"));
  });
  it("bindet den Authority-Vertrag fail-closed in ein echtes Repository", () => {
    const root = repo({ "package.json": "{}\n" });
    expect(findingsOf(root)).toContain("[authority] AUTHORITY_CONFIG_PATH_MISSING:quality/authoritative-sources.json");
  });

  it("ein regelkonformes Modul ist gruen", () => {
    expect(findingsOf(repo(goodModule))).toEqual([]);
  });

  it("bindet den aktuellen Repo-Stand vollstaendig und sortiert an die Kandidaten-Baseline", () => {
    const baseline = JSON.parse(readFileSync(path.resolve(process.cwd(), BASELINE_PATH), "utf8"));
    const actual = collectUnownedEntrypoints(process.cwd());
    expect(baseline.entrypointContract.status).toBe("TRANSITIONAL_BOOTSTRAP_SHRINK_ONLY");
    expect(baseline.entrypointContract.entries).toEqual(actual);
    expect(actual.map((entry: EntrypointBaselineEntry) => entry.path)).toEqual([...actual.map((entry: EntrypointBaselineEntry) => entry.path)].sort());
  });

  it("seedet nur einmal mit gebundener Mission und der allgemeine Updateweg rehasht nicht", () => {
    const root = seedLegacyEntrypoint();
    expect(findingsOf(root)).toEqual([]);
    const before = JSON.parse(readFileSync(path.join(root, BASELINE_PATH), "utf8")).entrypointContract;
    expect(() => bootstrapEntrypointBaseline(root)).toThrow(/Rebootstrap\/Rehash ist verboten/);
    writeBaseline(root);
    const after = JSON.parse(readFileSync(path.join(root, BASELINE_PATH), "utf8")).entrypointContract;
    expect(after).toEqual(before);

    const denied = repo({
      ...goodModule,
      [BASELINE_PATH]: JSON.stringify({ uiContract: { allowedLegacyFiles: [] } }),
      "src/app/unowned/page.tsx": "export default function Page(){ return null; }\n",
    });
    expect(() => bootstrapEntrypointBaseline(denied)).toThrow(/Bootstrap verweigert/);
  });

  it("erlaubt den ersten Abschnitt gegen eine Basis ohne EntryPoint-Vertrag nur in der Bootstrap-Mission", () => {
    const base = repo({ [BASELINE_PATH]: JSON.stringify({ uiContract: { allowedLegacyFiles: [] } }) });
    const candidate = seedLegacyEntrypoint();
    expect(findingsOf(candidate, { baseBaselinePath: path.join(base, BASELINE_PATH) })).toEqual([]);

    writeFileSync(path.join(candidate, "missions/F1_ORDER_TO_CASH_PILOT_001.yml"), "active_package: OTHER\nentrypoint_baseline_expected_count: 1\n");
    expect(findingsOf(candidate, { baseBaselinePath: path.join(base, BASELINE_PATH) })).toContainEqual(
      expect.stringContaining("erstmaliger entrypointContract ist nur im owner-freigegebenen Paket"),
    );
  });

  it("weist Add, Rename, Edit, Delete und Modularize der Legacy-Entrypoints fail-closed ab", () => {
    const edited = seedLegacyEntrypoint();
    writeFileSync(path.join(edited, "src/app/unowned/page.tsx"), "export default function Page(){ return 1; }\n");
    expect(findingsOf(edited)).toContainEqual(expect.stringContaining("Legacy-Entrypoint-Hash driftet"));

    const added = seedLegacyEntrypoint();
    mkdirSync(path.join(added, "src/app/new"), { recursive: true });
    writeFileSync(path.join(added, "src/app/new/page.tsx"), "export default function Page(){ return null; }\n");
    expect(findingsOf(added)).toContainEqual(expect.stringContaining("src/app/new/page.tsx: neuer unowned Next-Entrypoint"));

    const renamed = seedLegacyEntrypoint();
    rmSync(path.join(renamed, "src/app/unowned/page.tsx"));
    mkdirSync(path.join(renamed, "src/app/renamed"), { recursive: true });
    writeFileSync(path.join(renamed, "src/app/renamed/page.tsx"), "export default function Page(){ return null; }\n");
    const renamedFindings = findingsOf(renamed);
    expect(renamedFindings).toContainEqual(expect.stringContaining("src/app/renamed/page.tsx: neuer unowned Next-Entrypoint"));
    expect(renamedFindings).toContainEqual(expect.stringContaining("Legacy-Entrypoint 'src/app/unowned/page.tsx' fehlt"));

    const deleted = seedLegacyEntrypoint();
    rmSync(path.join(deleted, "src/app/unowned/page.tsx"));
    expect(findingsOf(deleted)).toContainEqual(expect.stringContaining("Legacy-Entrypoint 'src/app/unowned/page.tsx' fehlt"));

    const modularized = seedLegacyEntrypoint();
    writeFileSync(path.join(modularized, "src/app/unowned/page.tsx"), `${IMP} { readOrder } from "@/modules/orders/public";\nexport default readOrder;\n`);
    expect(findingsOf(modularized)).toContainEqual(expect.stringContaining("ist jetzt Modul 'orders' zugeordnet und muss aus entrypointContract entfernt werden"));
  });

  it("verweigert Rehash und Baseline-Wachstum gegen die geschuetzte Basis", () => {
    const base = seedLegacyEntrypoint();
    const changedHash = seedLegacyEntrypoint();
    const changedBaselinePath = path.join(changedHash, BASELINE_PATH);
    const changedBaseline = JSON.parse(readFileSync(changedBaselinePath, "utf8"));
    changedBaseline.entrypointContract.entries[0].sha256 = "A".repeat(64);
    writeFileSync(changedBaselinePath, JSON.stringify(changedBaseline));
    expect(findingsOf(changedHash, { baseBaselinePath: path.join(base, BASELINE_PATH) })).toContainEqual(expect.stringContaining("Hash fuer 'src/app/unowned/page.tsx' darf nicht aktualisiert werden"));

    const grown = seedLegacyEntrypoint();
    const grownPage = path.join(grown, "src/app/another/page.tsx");
    mkdirSync(path.dirname(grownPage), { recursive: true });
    writeFileSync(grownPage, "export default function Page(){ return null; }\n");
    const grownBaselinePath = path.join(grown, BASELINE_PATH);
    const grownBaseline = JSON.parse(readFileSync(grownBaselinePath, "utf8"));
    const hash = collectUnownedEntrypoints(grown).find((entry: EntrypointBaselineEntry) => entry.path === "src/app/another/page.tsx")!.sha256;
    grownBaseline.entrypointContract.entries.unshift({ path: "src/app/another/page.tsx", sha256: hash });
    writeFileSync(grownBaselinePath, JSON.stringify(grownBaseline));
    expect(findingsOf(grown, { baseBaselinePath: path.join(base, BASELINE_PATH) })).toContainEqual(expect.stringContaining("neuer Legacy-Entrypoint 'src/app/another/page.tsx' ist verboten"));
  });

  it("prueft nur echte case-sensitive Next-Kompositionsdateien", () => {
    const root = repo({
      ...goodModule,
      "src/app/unowned/page.mts": "export default null;\n",
      "src/app/unowned/route.ts": "export const GET = () => null;\n",
      "src/app/unowned/Page.tsx": "export default null;\n",
      "src/app/unowned/page.TSX": "export default null;\n",
    });
    expect(findingsOf(root)).toEqual([]);
  });

  it("weist einen global unowned Next-Entrypoint ohne Baseline oder Manifest-Fassade ab", () => {
    const root = repo({
      ...goodModule,
      "src/app/unowned/page.tsx": `${IMP} LocalProduct from "./LocalProduct";\nexport default LocalProduct;\n`,
      "src/app/unowned/LocalProduct.tsx": "export default function LocalProduct(){ return null; }\n",
    });
    expect(findingsOf(root)).toContainEqual(expect.stringContaining("src/app/unowned/page.tsx: neuer unowned Next-Entrypoint"));
  });

  it("Modulordner ohne Manifest = FAIL", () => {
    const root = repo({ "src/modules/orders/public.ts": "export const x = 1;\n" });
    expect(findingsOf(root)).toEqual([expect.stringContaining("[naht1] src/modules/orders/orders.manifest.json: Manifest fehlt")]);
  });

  it("moduleId != Ordnername, fehlende public.ts, unbekanntes Feld, ungueltige version = FAIL", () => {
    const root = repo({
      "src/modules/orders/orders.manifest.json": JSON.stringify({ moduleId: "auftraege", version: "1", owner: "k", fremd: true }),
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("moduleId 'auftraege' != Ordnername 'orders'"));
    expect(f).toContainEqual(expect.stringContaining("public.ts fehlt"));
    expect(f).toContainEqual(expect.stringContaining("unbekanntes Feld 'fremd'"));
    expect(f).toContainEqual(expect.stringContaining("$.version: '1' verletzt pattern"));
  });

  it("publicExports muss die eigene Fassade sein und von public.ts exportiert werden", () => {
    const root = repo({
      ...goodModule,
      "src/modules/orders/orders.manifest.json": manifest("orders", {
        publicExports: ["@/modules/orders/public#missing", "@/lib/orders/x#readOrder", "@/modules/other/public#y"],
      }),
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("exportiert 'missing' nicht"));
    expect(f).toContainEqual(expect.stringContaining("'@/lib/orders/x#readOrder' muss '@/modules/orders/public#Symbol' sein"));
    expect(f).toContainEqual(expect.stringContaining("'@/modules/other/public#y' muss '@/modules/orders/public#Symbol' sein"));
  });

  it("gleicht Manifest und public/server-public-Fassadenexports bidirektional exakt ab", () => {
    const root = repo({
      "src/modules/customers/customers.manifest.json": manifest("customers", {
        publicExports: [
          "@/modules/customers/public#CustomerView",
          "@/modules/customers/server-public#createCustomer",
        ],
      }),
      "src/modules/customers/public.ts": `${EXP} { CustomerView, HiddenClientPort } from "./ui/CustomerView";\n`,
      "src/modules/customers/server-public.ts": `${IMP} "server-only";\n${EXP} { createCustomer, hiddenServerCommand } from "./server/createCustomer";\n`,
      "src/modules/customers/ui/CustomerView.tsx": "export const CustomerView = () => null; export const HiddenClientPort = () => null;\n",
      "src/modules/customers/server/createCustomer.ts": `${IMP} "server-only";\nexport const createCustomer = () => null; export const hiddenServerCommand = () => null;\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("public.ts: exportiert 'HiddenClientPort', fehlt aber in publicExports"));
    expect(f).toContainEqual(expect.stringContaining("server-public.ts: exportiert 'hiddenServerCommand', fehlt aber in publicExports"));
    expect(f).toHaveLength(2);
  });

  it("verbietet jede Default-Export-Form in Fassaden und erlaubt den explizit benannten Default-Reexport", () => {
    const publicDefaultForms = [
      "export default function Port() {}\n",
      "export/* reviewer block-comment bypass */default function Port() {}\n",
      "export // reviewer line-comment bypass\n default function Port() {}\n",
      "export default function() {}\n",
      "export default class Port {}\n",
      "export default class {}\n",
      "export default (() => null);\n",
      "const Port = () => null;\nexport default Port;\n",
      "const Port = () => null;\nexport { Port as default };\n",
      "const Port = () => null;\nexport { Port /* comment */ as /* comment */ default };\n",
      'export { default } from "./Port";\n',
      'export { /* comment */ default /* comment */ } from "./Port";\n',
    ];
    for (const publicSource of publicDefaultForms) {
      const root = repo({
        "src/modules/orders/orders.manifest.json": manifest("orders"),
        "src/modules/orders/public.ts": publicSource,
        "src/modules/orders/Port.ts": "export default function Port() {}\n",
      });
      expect(findingsOf(root)).toContainEqual(expect.stringContaining("src/modules/orders/public.ts: Default-Export verboten"));
    }

    const serverRoot = repo({
      "src/modules/customers/customers.manifest.json": manifest("customers"),
      "src/modules/customers/public.ts": "export {};\n",
      "src/modules/customers/server-public.ts": 'import "server-only";\nexport/* comment */default async function createCustomer() {}\n',
    });
    expect(findingsOf(serverRoot)).toContainEqual(expect.stringContaining("src/modules/customers/server-public.ts: Default-Export verboten"));

    const namedReexportRoot = repo({
      "src/modules/orders/orders.manifest.json": manifest("orders", {
        publicExports: ["@/modules/orders/public#Port"],
      }),
      "src/modules/orders/public.ts": 'export { /* source default */ default /* explicit alias */ as Port } from "./Port";\n',
      "src/modules/orders/Port.ts": "export default function Port() {}\n",
    });
    expect(findingsOf(namedReexportRoot)).toEqual([]);

    const harmlessTextRoot = repo({
      "src/modules/orders/orders.manifest.json": manifest("orders", {
        publicExports: [
          "@/modules/orders/public#Port",
          "@/modules/orders/public#description",
          "@/modules/orders/public#template",
        ],
      }),
      "src/modules/orders/public.ts": [
        "// export default function FalsePositive() {}",
        "const description = 'export default';",
        "const template = `export default class FalsePositive {}`;",
        "class Port {}",
        "export { Port, description, template };",
      ].join("\n"),
    });
    expect(findingsOf(harmlessTextRoot)).toEqual([]);

    const exportEqualsRoot = repo({
      "src/modules/orders/orders.manifest.json": manifest("orders"),
      "src/modules/orders/public.ts": "const Port = () => null;\nexport = Port;\n",
    });
    expect(findingsOf(exportEqualsRoot)).toContainEqual(expect.stringContaining("src/modules/orders/public.ts: 'export =' verboten"));

    const syntaxErrorRoot = repo({
      "src/modules/orders/orders.manifest.json": manifest("orders"),
      "src/modules/orders/public.ts": 'export { Port as } from "./Port";\n',
      "src/modules/orders/Port.ts": "export const Port = () => null;\n",
    });
    expect(findingsOf(syntaxErrorRoot)).toContainEqual(expect.stringContaining("Fassade syntaktisch oder semantisch nicht eindeutig analysierbar"));
  });

  it("trennt browser-sichere public- und explizite server-public-Fassade", () => {
    const root = repo({
      "src/modules/customers/customers.manifest.json": manifest("customers", {
        publicExports: [
          "@/modules/customers/public#CustomerView",
          "@/modules/customers/public#CustomerInput",
          "@/modules/customers/server-public#CustomerInput",
          "@/modules/customers/server-public#createCustomer",
        ],
      }),
      "src/modules/customers/public.ts": `${EXP} { CustomerView } from "./ui/CustomerView";\n${EXP} type { CustomerInput } from "./server/types";\n`,
      "src/modules/customers/server-public.ts": `${IMP} "server-only";\n${EXP} { createCustomer } from "./server/createCustomer";\n${EXP} type { CustomerInput } from "./server/types";\n`,
      "src/modules/customers/ui/CustomerView.tsx": "export const CustomerView = () => null;\n",
      "src/modules/customers/server/types.ts": "export type CustomerInput = { name: string };\n",
      "src/modules/customers/server/createCustomer.ts": `${IMP} "server-only";\n${IMP} { sql } from "drizzle-orm";\nexport const createCustomer = () => sql;\n`,
      "src/app/actions/customers.actions.ts": `"use server";\n${IMP} { createCustomer } from "@/modules/customers/server-public";\nexport const action = createCustomer;\n`,
      "src/app/customers/CustomersAppAdapter.tsx": `${IMP} { CustomerView } from "@/modules/customers/public";\nexport const CustomersAppAdapter = CustomerView;\n`,
      "src/test/customer.integration.test.ts": `${IMP} { createCustomer } from "@/modules/customers/server-public";\nvoid createCustomer;\n`,
    });
    expect(findingsOf(root)).toEqual([]);
  });

  it("weist server-only im transitiven Client-Fassadengraph und fehlende Servermarkierung ab", () => {
    const root = repo({
      "src/modules/customers/customers.manifest.json": manifest("customers", {
        publicExports: [
          "@/modules/customers/public#CustomerView",
          "@/modules/customers/server-public#createCustomer",
        ],
      }),
      "src/modules/customers/public.ts": `${EXP} { CustomerView } from "./ui/CustomerView";\n`,
      "src/modules/customers/server-public.ts": `${EXP} { createCustomer } from "./server/createCustomer";\n`,
      "src/modules/customers/ui/CustomerView.tsx": `${EXP} { createCustomer as CustomerView } from "../server/createCustomer";\n`,
      "src/modules/customers/server/createCustomer.ts": `${IMP} "server-only";\nexport const createCustomer = () => null;\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("Client-Fassade ist nicht browser-sicher"));
    expect(f).toContainEqual(expect.stringContaining("importiert server-only 'server-only'"));
    expect(f).toContainEqual(expect.stringContaining("Server-Fassade muss direkt 'server-only' importieren"));
  });

  it("dependencies muessen existierende Module sein; Selbstabhaengigkeit = FAIL", () => {
    const root = repo({
      ...goodModule,
      "src/modules/orders/orders.manifest.json": manifest("orders", { dependencies: ["orders", "auth"] }),
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("dependency 'auth' ist kein Modul"));
    expect(f).toContainEqual(expect.stringContaining("haengt von sich selbst ab"));
  });

  it("Fach mit Modul darf nicht mehr in app/components/lib/features liegen", () => {
    const root = repo({
      ...goodModule,
      "src/components/orders/OrderCard.tsx": "export const OrderCard = () => null;\n",
      "src/lib/orders/read.ts": "export const r = 1;\n",
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht1] src/components/orders/OrderCard.tsx: Fach 'orders' hat ein Modul"));
    expect(f).toContainEqual(expect.stringContaining("[naht1] src/lib/orders/read.ts: Fach 'orders' hat ein Modul"));
  });

  it("erlaubt ausschliesslich duenne Next-Entrypoints und manifestgebundene typisierte AppAdapter als App-Kompositionsnaht", () => {
    const root = repo({
      ...goodModule,
      "src/app/orders/page.tsx": `${IMP} { OrdersAppAdapter } from "./OrdersAppAdapter";\nexport default function Page(){ return OrdersAppAdapter(); }\n`,
      "src/app/orders/[id]/page.tsx": `${IMP} { OrderCardAppAdapter } from "../OrderCardAppAdapter";\nexport default function Page(){ return OrderCardAppAdapter({ orderId: "x" }); }\n`,
      "src/app/orders/OrdersAppAdapter.tsx": `${IMP} { readOrder } from "@/modules/orders/public";\n${IMP} { action } from "@/app/actions/orders.actions";\nexport function OrdersAppAdapter(){ void action; return readOrder(); }\n`,
      "src/app/orders/OrderCardAppAdapter.tsx": `${IMP} { readOrder } from "@/modules/orders/public";\nexport function OrderCardAppAdapter({ fallbackHref }: { fallbackHref?: "/orders" }){ void fallbackHref; return readOrder(); }\n`,
    });
    expect(findingsOf(root)).toEqual([]);
  });

  it("ordnet den realen Routen-/Modul-Mismatch warendurchlauf/WerkstattAppAdapter ueber die Werkstatt-Fassade zu", () => {
    const root = repo({
      ...goodWerkstattModule,
      "src/app/warendurchlauf/WerkstattAppAdapter.tsx": [
        `${IMP} { WerkstattView } from "@/modules/werkstatt/public";`,
        `${IMP} { useRouter } from "next/navigation";`,
        `${IMP} { action } from "@/app/actions/orders.actions";`,
        `${IMP} { useOverlayStore } from "@/lib/overlayStore";`,
        "export function WerkstattAppAdapter() { const router = useRouter(); void action; void useOverlayStore; router.push(\"/warendurchlauf/galvanik\"); return WerkstattView(); }",
      ].join("\n"),
    });
    expect(findingsOf(root)).toEqual([]);
  });

  it("weist einen Next-Entrypoint ab, dessen Adapter einem anderen Fachmodul zugeordnet ist", () => {
    const root = repo({
      ...goodModule,
      ...goodWerkstattModule,
      "src/app/orders/page.tsx": `${IMP} { OrdersAppAdapter } from "./OrdersAppAdapter";\nexport default function Page(){ return OrdersAppAdapter(); }\n`,
      "src/app/orders/OrdersAppAdapter.tsx": `${IMP} { WerkstattView } from "@/modules/werkstatt/public";\nexport function OrdersAppAdapter(){ return WerkstattView(); }\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/page.tsx:1: Next-Entrypoint darf lokalen Code nur ueber @/modules/orders/public"));
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/page.tsx: App-Kompositionsdatei muss @/modules/orders/public konsumieren"));
  });

  it("weist beliebige App-Dateien, actions/server/domain, fehlende Modulnaht, Tiefimport und generische URL-Tunnel ab", () => {
    const root = repo({
      ...goodModule,
      "src/app/orders/page.tsx": "export default function Page(){ return null; }\n",
      "src/app/orders/actions.ts": "export const action = 1;\n",
      "src/app/orders/server/read.ts": "export const read = 1;\n",
      "src/app/orders/domain/calculate.ts": "export const calculate = 1;\n",
      "src/app/orders/BadAppAdapter.tsx": `${IMP} { x } from "@/modules/orders/server/readOrder";\n${IMP} { db } from "@/db";\nexport const BadAppAdapter = ({ href }: { href: string }) => href || "/foreign";\n`,
      "src/components/orders/Card.tsx": "export const Card = () => null;\n",
      "src/lib/orders/read.ts": "export const read = 1;\n",
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/page.tsx: App-Kompositionsdatei muss"));
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/actions.ts: Fach 'orders' hat ein Modul"));
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/server/read.ts: Fach 'orders' hat ein Modul"));
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/domain/calculate.ts: Fach 'orders' hat ein Modul"));
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/BadAppAdapter.tsx:2: AppAdapter darf keine DB-, Supabase-, Repository- oder Command-Implementierung"));
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/BadAppAdapter.tsx: AppAdapter muss genau eine kanonische Modul-public-Fassade importieren; Zuordnung ist keine"));
    expect(f).toContainEqual(expect.stringContaining("href/url/route/pathname:string-Tunnel"));
    expect(f).toContainEqual(expect.stringContaining("src/components/orders/Card.tsx: Fach 'orders' hat ein Modul"));
    expect(f).toContainEqual(expect.stringContaining("src/lib/orders/read.ts: Fach 'orders' hat ein Modul"));
  });

  it("prueft verbotene Implementierungsimporte auch beim realen Routen-/Modul-Mismatch", () => {
    const root = repo({
      ...goodWerkstattModule,
      "src/app/warendurchlauf/WerkstattAppAdapter.tsx": [
        `${IMP} { WerkstattView } from "@/modules/werkstatt/public";`,
        `${IMP} { supabase } from "@/lib/supabase/client";`,
        `${IMP} { orderRepository } from "@/lib/server/orderRepository";`,
        `${IMP} { recordGoodsOutCommand } from "@/lib/server/recordGoodsOutCommand";`,
        `${IMP} { privilegedDb } from "@/lib/server/privilegedDb";`,
        `${IMP} { relativePrivilegedDb } from "../../lib/server/privilegedDb";`,
        "export function WerkstattAppAdapter() { void supabase; void orderRepository; void recordGoodsOutCommand; void privilegedDb; void relativePrivilegedDb; return WerkstattView(); }",
      ].join("\n"),
    });
    const f = findingsOf(root);
    for (const line of [2, 3, 4, 5, 6]) {
      expect(f).toContainEqual(expect.stringContaining(`src/app/warendurchlauf/WerkstattAppAdapter.tsx:${line}: AppAdapter darf keine DB-, Supabase-, Repository- oder Command-Implementierung`));
    }
    expect(f).toHaveLength(5);
  });

  it("erkennt alle AppAdapter-Endungen case-insensitiv, meldet die Namensform und prueft ihren Inhalt weiter", () => {
    const unsafeAdapters = [
      ["unsafeAppAdapter.tsx", "@/utils/supabase/client"],
      ["UnsafeMixedappadapter.jsx", "@/lib/supabase/client"],
      ["UnsafeScriptAPPADAPTER.js", "@supabase/supabase-js"],
      ["UnsafeTypedAppAdapter.ts", "../../../utils/supabase/client"],
      ["UnsafeUpperAppAdapter.TSX", "@/lib/server/recordGoodsOutCommand"],
    ] as const;
    const files: Record<string, string> = { ...goodModule };
    for (const [filename, implementationImport] of unsafeAdapters) {
      files[`src/app/orders/${filename}`] = [
        `${IMP} { readOrder } from "@/modules/orders/public";`,
        `${IMP} { unsafe } from "${implementationImport}";`,
        "export function Adapter() { void unsafe; return readOrder(); }",
      ].join("\n");
    }

    const f = findingsOf(repo(files));
    for (const [filename, implementationImport] of unsafeAdapters) {
      expect(f).toContainEqual(expect.stringContaining(`src/app/orders/${filename}: AppAdapter-Dateiname muss kanonisch '<PascalCase>AppAdapter.tsx' geschrieben sein`));
      expect(f).toContainEqual(expect.stringContaining(`src/app/orders/${filename}:2: AppAdapter darf keine DB-, Supabase-, Repository- oder Command-Implementierung importieren ('${implementationImport}')`));
    }
    expect(f).toHaveLength(unsafeAdapters.length * 2);
  });

  it("weist fehlende, mehrdeutige und ungueltige Modulzuordnung direkter AppAdapter fail-closed ab", () => {
    const root = repo({
      ...goodModule,
      ...goodWerkstattModule,
      "src/modules/broken/broken.manifest.json": manifest("wrong"),
      "src/modules/broken/public.ts": "export const BrokenView = () => null;\n",
      "src/app/warendurchlauf/OrphanAppAdapter.tsx": `${IMP} { action } from "@/app/actions/orders.actions";\nexport function OrphanAppAdapter() { void action; return null; }\n`,
      "src/app/warendurchlauf/AmbiguousAppAdapter.tsx": `${IMP} { readOrder } from "@/modules/orders/public";\n${IMP} { WerkstattView } from "@/modules/werkstatt/public";\nexport function AmbiguousAppAdapter() { readOrder(); return WerkstattView(); }\n`,
      "src/app/broken/BrokenAppAdapter.tsx": `${IMP} { BrokenView } from "@/modules/broken/public";\nexport function BrokenAppAdapter() { return BrokenView(); }\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("src/app/warendurchlauf/OrphanAppAdapter.tsx: AppAdapter muss genau eine kanonische Modul-public-Fassade importieren; Zuordnung ist keine"));
    expect(f).toContainEqual(expect.stringContaining("src/app/warendurchlauf/AmbiguousAppAdapter.tsx: AppAdapter muss genau eine kanonische Modul-public-Fassade importieren; Zuordnung ist mehrere (orders, werkstatt)"));
    expect(f).toContainEqual(expect.stringContaining("src/app/broken/BrokenAppAdapter.tsx: AppAdapter-Fassade '@/modules/broken/public' gehoert nicht zu einem gueltigen Manifest"));
  });

  it("weist breite Route-Props ab und laesst enge Literal-Fallbacks sowie konkrete App-Navigation zu", () => {
    const root = repo({
      ...goodModule,
      "src/app/orders/FallbackAppAdapter.tsx": `${IMP} { readOrder } from "@/modules/orders/public";\nexport function FallbackAppAdapter({ fallbackHref }: { fallbackHref?: string }) { void fallbackHref; return readOrder(); }\n`,
      "src/app/orders/TargetAppAdapter.tsx": `${IMP} { readOrder } from "@/modules/orders/public";\nexport function TargetAppAdapter({ targetUrl }: { targetUrl: string }) { void targetUrl; return readOrder(); }\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/FallbackAppAdapter.tsx:2: AppAdapter darf keinen breit typisierten href/url/route/pathname:string-Tunnel"));
    expect(f).toContainEqual(expect.stringContaining("src/app/orders/TargetAppAdapter.tsx:2: AppAdapter darf keinen breit typisierten href/url/route/pathname:string-Tunnel"));
    expect(f).toHaveLength(2);
  });

  it("Schema-Validator deckt object/required/additionalProperties/array/pattern/minLength ab", () => {
    const schema = JSON.parse(REAL_SCHEMA);
    expect(validateAgainstSchema({ moduleId: "a", version: "0.1.0", owner: "x" }, schema)).toEqual([]);
    expect(validateAgainstSchema({ moduleId: "A", version: "0.1.0", owner: "" }, schema)).toEqual([
      expect.stringContaining("$.moduleId: 'A' verletzt pattern"),
      expect.stringContaining("$.owner: kuerzer als minLength 1"),
    ]);
    expect(validateAgainstSchema({ moduleId: "a", version: "0.1.0", owner: "x", ownsTables: ["orders"] }, schema)).toEqual([
      expect.stringContaining("$.ownsTables[0]: 'orders' verletzt pattern"),
    ]);
    expect(validateAgainstSchema({ moduleId: "a", version: "0.1.0", owner: "x", storagePurposes: [{ bucket: "b" }] }, schema)).toEqual([
      expect.stringContaining("$.storagePurposes[0]: Pflichtfeld 'purpose' fehlt"),
    ]);
  });
});

describe("S1 Naht 2 — positive Fassade / Tiefimport-Verbot", () => {
  const consumer = { "src/modules/invoices/invoices.manifest.json": manifest("invoices"), "src/modules/invoices/public.ts": "export {};\n" };

  it("Import ueber @/modules/<fach>/public ist erlaubt (Alias und relativ)", () => {
    const root = repo({
      ...goodModule,
      ...consumer,
      "src/modules/invoices/server/a.ts": 'import { readOrder } from "@/modules/orders/public";\nexport const a = readOrder;\n',
      "src/modules/invoices/server/b.ts": 'import { readOrder } from "../../orders/public";\nexport const b = readOrder;\n',
      "src/app/page.tsx": 'import { readOrder } from "@/modules/orders/public";\nexport default readOrder;\n',
    });
    expect(findingsOf(root)).toEqual([]);
  });

  it("Tiefimport in ein Fremdmodul = FAIL (Alias, relativ, dynamic import, export-from, vi.mock)", () => {
    const root = repo({
      ...goodModule,
      ...consumer,
      // Die Import-Schluesselwoerter werden zusammengesetzt, damit DIESE Datei den
      // Naht-2-Scan des echten Repos nicht selbst ausloest.
      "src/modules/invoices/server/a.ts": `${IMP} { readOrder } from "@/modules/orders/server/readOrder";\n`,
      "src/modules/invoices/server/b.ts": `${IMP} { readOrder } from "../../orders/server/readOrder";\n`,
      "src/app/page.tsx": `const m = await ${IMP}("@/modules/orders/server/readOrder");\n`,
      "src/app/re.ts": `${EXP} * from "@/modules/orders/server/readOrder";\n`,
      "src/app/x.test.ts": `${MOCK}("@/modules/orders/server/readOrder", () => ({}));\n`,
      "src/app/root.ts": `${IMP} * as o from "@/modules/orders";\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/modules/invoices/server/a.ts:1: Tiefimport '@/modules/orders/server/readOrder'"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/modules/invoices/server/b.ts:1: Tiefimport '../../orders/server/readOrder'"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/page.tsx:1: Tiefimport"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/re.ts:1: Tiefimport"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/x.test.ts:1: Tiefimport"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/root.ts:1: Tiefimport '@/modules/orders'"));
    expect(f).toContainEqual(expect.stringContaining("[naht1] src/app/page.tsx: neuer unowned Next-Entrypoint"));
    expect(f).toHaveLength(7);
  });

  it("erlaubt server-public nur fuer Server Actions und Real-DB-Tests; Client, Re-Export und Tiefimport bleiben rot", () => {
    const root = repo({
      "src/modules/customers/customers.manifest.json": manifest("customers", {
        publicExports: [
          "@/modules/customers/public#CustomerView",
          "@/modules/customers/server-public#createCustomer",
        ],
      }),
      "src/modules/customers/public.ts": `${EXP} { CustomerView } from "./ui/CustomerView";\n`,
      "src/modules/customers/server-public.ts": `${IMP} "server-only";\n${EXP} { createCustomer } from "./server/createCustomer";\n`,
      "src/modules/customers/ui/CustomerView.tsx": "export const CustomerView = () => null;\n",
      "src/modules/customers/server/createCustomer.ts": `${IMP} "server-only";\nexport const createCustomer = () => null;\n`,
      "src/app/customers/CustomersAppAdapter.tsx": `${IMP} { CustomerView } from "@/modules/customers/public";\n${IMP} { createCustomer } from "@/modules/customers/server-public";\nexport const CustomersAppAdapter = () => { void createCustomer; return CustomerView(); };\n`,
      "src/app/client.tsx": `${IMP} { createCustomer } from "@/modules/customers/server-public";\nvoid createCustomer;\n`,
      "src/app/actions/bad.actions.ts": `"use server";\n${IMP} { createCustomer } from "@/modules/customers/server/createCustomer";\nvoid createCustomer;\n`,
      "src/app/actions/missing-server-marker.actions.ts": `${IMP} { createCustomer } from "@/modules/customers/server-public";\nvoid createCustomer;\n`,
      "src/app/actions/late-server-directive.actions.ts": `${IMP} "./setup";\n"use server";\n${IMP} { createCustomer } from "@/modules/customers/server-public";\nvoid createCustomer;\n`,
      "src/app/actions/reexport.actions.ts": `"use server";\n${EXP} { createCustomer } from "@/modules/customers/server-public";\n`,
      "src/test/customer.integration.test.tsx": `${IMP} { createCustomer } from "@/modules/customers/server-public";\nvoid createCustomer;\n`,
      "src/app/reexport.ts": `${EXP} { createCustomer } from "@/modules/customers/server-public";\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("src/app/customers/CustomersAppAdapter.tsx:2: Server-Fassade"));
    expect(f).toContainEqual(expect.stringContaining("src/app/client.tsx:1: Server-Fassade"));
    expect(f).toContainEqual(expect.stringContaining("src/app/reexport.ts:1: Server-Fassade"));
    expect(f).toContainEqual(expect.stringContaining("src/app/actions/bad.actions.ts:2: Tiefimport"));
    expect(f).toContainEqual(expect.stringContaining("src/app/actions/missing-server-marker.actions.ts:1: Server-Fassade"));
    expect(f).toContainEqual(expect.stringContaining("src/app/actions/late-server-directive.actions.ts:3: Server-Fassade"));
    expect(f).toContainEqual(expect.stringContaining("src/app/actions/reexport.actions.ts:2: Server-Fassade"));
    expect(f).toContainEqual(expect.stringContaining("darf nicht re-exportiert werden"));
    expect(f).toContainEqual(expect.stringContaining("src/test/customer.integration.test.tsx:1: Server-Fassade"));
  });

  it("E2 permits only the named server-only read composition; every other non-Action path stays red", () => {
    const projector = "src/lib/server/todayProjection.ts";
    const source = `${IMP} 'server-only';\n${IMP} { readCustomerProfile as readProfile } from '@/modules/customers/server-public';\n${EXP} type ProjectorAuthorization = Readonly<{tenantId:string}>;\n${EXP} async function refreshTodayModel(){return readProfile();}\n${EXP} async function rebuildTodayModel(){return readProfile();}\n`;
    expect(validTodayProjectorComposition(source)).toBe(true);
    expect(allowedServerFacadeConsumer(projector, source)).toBe(true);
    for (const file of ["src/lib/server/anotherProjection.ts", "src/lib/server/todayProjection2.ts", "src/app/client.tsx", "src/app/api/heute/route.ts"]) {
      expect(allowedServerFacadeConsumer(file, source), file).toBe(false);
    }
    const readModule = {
      "src/modules/customers/customers.manifest.json": manifest("customers", { publicExports: ["@/modules/customers/server-public#readCustomerProfile"] }),
      "src/modules/customers/public.ts": `${EXP} {};\n`,
      "src/modules/customers/server-public.ts": `${IMP} 'server-only';\n${EXP} {readCustomerProfile} from './server/readCustomerProfile';\n`,
      "src/modules/customers/server/readCustomerProfile.ts": `${EXP} const readCustomerProfile=()=>null;\n`,
    };
    expect(findingsOf(repo({...readModule,[projector]:source}))).toEqual([]);
    const badPath = findingsOf(repo({...readModule,"src/lib/server/anotherProjection.ts":source}));
    expect(badPath).toContainEqual(expect.stringContaining("anotherProjection.ts:2: Server-Fassade"));
    const directive = findingsOf(repo({...readModule,[projector]:source+"'use server';\n"}));
    expect(directive).toContainEqual(expect.stringContaining("E2-Projektor muss server-only bleiben"));
  });

  it("E2 batch reader permits exactly the named customer batch export at the one projector root", () => {
    // Contract-only synthetic modules; no business function or DB is simulated.
    const projector = "src/lib/server/todayProjection.ts";
    const source = `${IMP} 'server-only';\n${IMP} { readCustomerProfiles as readProfiles } from '@/modules/customers/server-public';\n${EXP} type ProjectorAuthorization = Readonly<{tenantId:string}>;\n${EXP} async function refreshTodayModel(){return readProfiles();}\n${EXP} async function rebuildTodayModel(){return readProfiles();}\n`;
    expect(validTodayProjectorComposition(source)).toBe(true);
    expect(allowedServerFacadeConsumer(projector, source)).toBe(true);
    const readModule = {
      "src/modules/customers/customers.manifest.json": manifest("customers", { publicExports: ["@/modules/customers/server-public#readCustomerProfiles"] }),
      "src/modules/customers/public.ts": `${EXP} {};\n`,
      "src/modules/customers/server-public.ts": `${IMP} 'server-only';\n${EXP} {readCustomerProfiles} from './server/readCustomerProfiles';\n`,
      "src/modules/customers/server/readCustomerProfiles.ts": `${EXP} const readCustomerProfiles=()=>null;\n`,
    };
    expect(findingsOf(repo({...readModule,[projector]:source}))).toEqual([]);
    for (const file of ["src/lib/server/anotherProjection.ts", "src/lib/server/todayProjection2.ts", "src/app/client.tsx", "src/app/api/heute/route.ts"]) {
      expect(allowedServerFacadeConsumer(file, source), file).toBe(false);
      expect(findingsOf(repo({...readModule,[file]:source}))).toContainEqual(expect.stringContaining(`${file}:2: Server-Fassade`));
    }
    expect(validTodayProjectorComposition(source.replace("{ readCustomerProfiles as readProfiles }", "{ createCustomer as readProfiles }"))).toBe(false);
  });

  it("E2 rejects Action directives, writers, whole facades, re-exports and any additional public API", () => {
    const source = `${IMP} 'server-only';\n${IMP} { readCustomerProfile } from '@/modules/customers/server-public';\n${EXP} type ProjectorAuthorization = Readonly<{tenantId:string}>;\n${EXP} async function refreshTodayModel(){return readCustomerProfile();}\n${EXP} async function rebuildTodayModel(){return readCustomerProfile();}\n`;
    const invalid = [
      source.replace(`${IMP} 'server-only';\n`, ""),
      `'use server';\n${source}`,
      source+"'use server';\n",
      source+"async function command(){'use server';}\n",
      source.replace("{ readCustomerProfile }", "{ createCustomer }"),
      source.replace("{ readCustomerProfile }", "* as reader"),
      source.replace("{ readCustomerProfile }", "reader"),
      source+`${EXP} const anotherRead=1;\n`,
      source+`${EXP} default refreshTodayModel;\n`,
      source+`${EXP} {readCustomerProfile};\n`,
      source+`${EXP} * from '@/modules/customers/server-public';\n`,
      source+`const facade=${IMP}('@/modules/customers/server-public');\n`,
      source+`type Facade=typeof ${IMP}('@/modules/customers/server-public');\n`,
      source.replace("@/modules/customers/server-public", "../../modules/customers/server-public").replace("{ readCustomerProfile }", "{ createCustomer }"),
      source.replace(`${EXP} type ProjectorAuthorization`, "type ProjectorAuthorization"),
    ];
    for (const candidate of invalid) expect(validTodayProjectorComposition(candidate), candidate).toBe(false);
  });

  it("T5c erlaubt benannte Auftragsleser nur in der Serverkomposition", () => {
    const file = "src/lib/server/ordersListRead.ts";
    const staticReaders = `${IMP} { readBetriebsruheInTransaction, readShippingSettings } from '@/modules/fundament/server-public';`;
    const dynamicReader = `const { readFinishedDispatchQueue: readQueue } = await ${IMP}('@/modules/orders/server-public');`;
    const source = `${IMP} 'server-only';\n${staticReaders}\nasync function readList() {\n${dynamicReader}\nreturn readQueue();\n}`;

    expect(allowedServerFacadeConsumer(file, source)).toBe(true);
    expect(allowedServerFacadeConsumer("src/lib/server/otherList.ts", source)).toBe(false);

    const rejected = [
      source.replace("readShippingSettings", "writeShippingSettings"),
      source.replace("/fundament/", "/lager/"),
      source.replace("readFinishedDispatchQueue", "readManualShippingBatch"),
      source.replace("/orders/", "/customers/"),
      source.replace(staticReaders, `${IMP} * as fundament from '@/modules/fundament/server-public';`),
      source.replace("{ readFinishedDispatchQueue: readQueue }", "readQueue"),
      source.replace("{ readFinishedDispatchQueue: readQueue }", "{ readFinishedDispatchQueue: readQueue, ...rest }"),
    ];
    for (const candidate of rejected) {
      expect(allowedServerFacadeConsumer(file, candidate), candidate).toBe(false);
    }
  });

  it("S38b keeps the named register imports at the one shared server composition", () => {
    const file = "src/lib/server/todayProjectionSchedule.ts";
    const projector = "src/lib/server/todayProjection.ts";
    const registerImport = `${IMP} { tagQuellen as onlyOrders } from '@/modules/orders/server-public';\n`;
    const source = `${IMP} 'server-only';\n${registerImport}`;
    expect(allowedServerFacadeConsumer(file, source)).toBe(true);
    expect(allowedServerFacadeConsumer(file, source.replace("/orders/", "/takt/"))).toBe(true);
    expect(allowedServerFacadeConsumer(file, source.replace("/orders/", "/takt/").replace("tagQuellen", "liesTaktAusfallZeilen"))).toBe(false);
    expect(allowedServerFacadeConsumer(file, source.replace("tagQuellen", "readManualShippingBatch"))).toBe(false);
    expect(allowedServerFacadeConsumer(file, source.replace("/orders/", "/lager/"))).toBe(false);
    expect(allowedServerFacadeConsumer(file, source.replace("{ tagQuellen as onlyOrders }", "* as onlyOrders"))).toBe(false);
    expect(allowedServerFacadeConsumer(file, source.replace(registerImport, `const all = ${IMP}('@/modules/orders/server-public');\n`))).toBe(false);
    expect(allowedServerFacadeConsumer(projector, source +
      `${EXP} type ProjectorAuthorization=Readonly<{tenantId:string}>;\n${EXP} function rebuildTodayModel(){}\n${EXP} function refreshTodayModel(){}\n`)).toBe(false);
  });

  it("S38b permits the two named task and outage readers only at the projector", () => {
    const source = `${IMP} 'server-only';\n` +
      `${IMP} { liesAufgabenFuerTag } from '@/modules/tasks/server-public';\n` +
      `${IMP} { liesTaktAusfallZeilen } from '@/modules/takt/server-public';\n` +
      `${EXP} type ProjectorAuthorization=Readonly<{tenantId:string}>;\n` +
      `${EXP} async function rebuildTodayModel(){return liesAufgabenFuerTag();}\n` +
      `${EXP} async function refreshTodayModel(){return liesTaktAusfallZeilen();}\n`;
    expect(validTodayProjectorComposition(source)).toBe(true);
    expect(validTodayProjectorComposition(source.replace("{ liesAufgabenFuerTag }", "{ completeTaskCommand }"))).toBe(false);
    expect(validTodayProjectorComposition(source.replace("{ liesTaktAusfallZeilen }", "{ starteTaktJobNeu }"))).toBe(false);
    expect(validTodayProjectorComposition(source.replace("{ liesTaktAusfallZeilen }", "{ tagQuellen }"))).toBe(false);
    expect(validTodayProjectorComposition(source.replace("{ liesTaktAusfallZeilen }", "* as takt"))).toBe(false);
    expect(validTodayProjectorComposition(source + `const takt = ${IMP}('@/modules/takt/server-public');\n`)).toBe(false);
  });

  it("E2 erlaubt tagQuellen aus lager nur mit dem festen Exportnamen", () => {
      const source = `${IMP} 'server-only';\n${IMP} { tagQuellen as lagerTagQuellen } from '@/modules/lager/server-public';\n${EXP} type ProjectorAuthorization = Readonly<{tenantId:string}>;\n${EXP} async function refreshTodayModel(){return lagerTagQuellen;}\n${EXP} async function rebuildTodayModel(){return lagerTagQuellen;}\n`;
      expect(validTodayProjectorComposition(source)).toBe(true);
    });

  it("E2 lehnt einen anderen lager-Export weiterhin ab", () => {
      const source = `${IMP} 'server-only';\n${IMP} { readLagerEinstellungen as lagerTagQuellen } from '@/modules/lager/server-public';\n${EXP} type ProjectorAuthorization = Readonly<{tenantId:string}>;\n${EXP} async function refreshTodayModel(){return lagerTagQuellen;}\n${EXP} async function rebuildTodayModel(){return lagerTagQuellen;}\n`;
      expect(validTodayProjectorComposition(source)).toBe(false);
    });
  it("Im eigenen Modul nur relative Imports; @/modules/<eigen>/... = FAIL", () => {
    const root = repo({
      ...goodModule,
      "src/modules/orders/ui/Card.tsx": `${IMP} { readOrder } from "@/modules/orders/server/readOrder";\nexport const Card = readOrder;\n`,
    });
    expect(findingsOf(root)).toEqual([expect.stringContaining("[naht2] src/modules/orders/ui/Card.tsx:1: Import im eigenen Modul muss relativ sein")]);
  });

  it("resolveSpec: Alias, relativ, Endungen, index; Pakete ignoriert", () => {
    expect(resolveSpec("src/app/page.tsx", "@/modules/orders/public")).toBe("src/modules/orders/public");
    expect(resolveSpec("src/modules/a/server/x.ts", "../../b/public.ts")).toBe("src/modules/b/public");
    // bewusst KEIN index-Kollaps (Red-Team P1): public/index ist nicht die Fassade
    expect(resolveSpec("src/modules/a/x.ts", "../b/server/index")).toBe("src/modules/b/server/index");
    expect(resolveSpec("src/app/page.tsx", "react")).toBeNull();
  });

  it("exportedSymbols erkennt Deklarationen und Re-Export-Listen inkl. as/type", () => {
    const names = exportedSymbols([
      "export const a = 1;",
      "export async function b() {}",
      "export type C = string;",
      "export { d, e as f, type G } from './x';",
      "export type { H } from './y';",
      "const hidden = 2;",
    ].join("\n"));
    expect([...names].sort()).toEqual(["C", "G", "H", "a", "b", "d", "f"]);
  });
});

describe("S1 Naht 4 — Cross-Modul-Fakten nur ueber v_*-Views", () => {
  it("eigene Tabellen und deklarierte v_*-Views sind erlaubt", () => {
    const root = repo({
      ...goodModule,
      "src/modules/invoices/invoices.manifest.json": manifest("invoices", {
        ownsTables: ["public.invoices", "private.invoice_numbers"],
        viewsFunctions: ["private.v_invoice_receipts", "private.issue_invoice_v1"],
      }),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/invoices/server/q.ts": [
        "export const q = sql`",
        "  UPDATE public.invoices SET x = 1;",
        "  INSERT INTO private.invoice_numbers (n) VALUES (1);",
        "  SELECT o.id FROM public.v_order_facts o JOIN private.v_invoice_receipts r ON r.order_id = o.id JOIN public.invoices i ON i.order_id = o.id;",
        "  SELECT * FROM private.issue_invoice_v1('order-id');",
        "`;",
      ].join("\n"),
    });
    expect(findingsOf(root)).toEqual([]);
  });
  it("erlaubt eine eindeutig registrierte private Sicht ohne v_-Präfix im eigenen Modul", () => {
    const root = repo({
      ...goodModule,
      "supabase/migrations/20261125130000_lager_sicht.sql": "CREATE VIEW private.lager_w1_vorschlaege WITH (security_invoker = true) AS SELECT 1 AS id;\n",
      "src/modules/lager/lager.manifest.json": manifest("lager", { viewsFunctions: ["private.lager_w1_vorschlaege"] }),
      "src/modules/lager/public.ts": "export {};\n",
      "src/modules/lager/server/read.ts": "export const q = sql`SELECT * FROM private.lager_w1_vorschlaege`;\n",
    });
    expect(findingsOf(root)).toEqual([]);
  });

  it("verwehrt dieselbe private Sicht einem fremden Modul", () => {
    const root = repo({
      ...goodModule,
      "supabase/migrations/20261125130000_lager_sicht.sql": "CREATE VIEW private.lager_w1_vorschlaege WITH (security_invoker = true) AS SELECT 1 AS id;\n",
      "src/modules/lager/lager.manifest.json": manifest("lager", { viewsFunctions: ["private.lager_w1_vorschlaege"] }),
      "src/modules/lager/public.ts": "export {};\n",
      "src/modules/invoices/invoices.manifest.json": manifest("invoices", { ownsTables: ["public.invoices"] }),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/invoices/server/read.ts": "export const q = sql`SELECT * FROM private.lager_w1_vorschlaege`;\n",
    });
    expect(findingsOf(root)).toContainEqual(expect.stringContaining("private View 'private.lager_w1_vorschlaege' gehoert lager"));
  });

  it.each([
    "-- CREATE VIEW private.test_zaehler AS SELECT 1;\n",
    "/*\nCREATE VIEW private.test_zaehler AS SELECT 1;\n*/\n",
    "/* /* SQL-Beispiel */\nCREATE VIEW private.test_zaehler AS SELECT 1;\n*/\n",
  ])("verwehrt die fremde Tabelle bei auskommentierter Sicht (%s)", auskommentiert => {
    const root = repo({
      ...goodModule,
      "supabase/migrations/20261125130000_test_zaehler.sql":
        auskommentiert + "CREATE TABLE private.test_zaehler (id integer);\n",
      "src/modules/invoices/invoices.manifest.json": manifest("invoices", { ownsTables: ["private.test_zaehler"] }),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/lager/lager.manifest.json": manifest("lager", { viewsFunctions: ["private.test_zaehler"] }),
      "src/modules/lager/public.ts": "export {};\n",
      "src/modules/lager/server/read.ts": "export const q = sql`SELECT * FROM private.test_zaehler`;\n",
    });
    expect(findingsOf(root)).toContainEqual(expect.stringContaining("Tabelle 'private.test_zaehler' gehoert nicht zu Modul 'lager'"));
  });

  it("erlaubt public Views moduluebergreifend, private Views/Funktionen aber nur ihrem deklarierenden Modul", () => {
    const root = repo({
      ...goodModule,
      "src/modules/orders/orders.manifest.json": manifest("orders", {
        publicExports: ["@/modules/orders/public#readOrder"],
        ownsTables: ["public.orders"],
        viewsFunctions: ["public.v_order_facts", "private.v_order_secret", "private.prepare_order_v1"],
      }),
      "src/modules/orders/server/privateRead.ts": "export const q = sql`select * from private.v_order_secret; select * from private.prepare_order_v1()`;\n",
      "src/modules/invoices/invoices.manifest.json": manifest("invoices", { ownsTables: ["public.invoices"] }),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/invoices/server/q.ts": "export const q = sql`select * from public.v_order_facts o join private.v_order_secret s on s.id = o.id; select * from private.prepare_order_v1()`;\n",
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht4] src/modules/invoices/server/q.ts:1: private View 'private.v_order_secret' gehoert orders"));
    expect(f).toContainEqual(expect.stringContaining("[naht4] src/modules/invoices/server/q.ts:1: private Funktion 'private.prepare_order_v1' gehoert orders"));
    expect(f).toHaveLength(2);
  });

  it("weist doppelte private-Relation-Deklaration fail-closed ab und verhindert Eigentumsumgehung", () => {
    const root = repo({
      ...goodModule,
      "src/modules/orders/orders.manifest.json": manifest("orders", {
        publicExports: ["@/modules/orders/public#readOrder"],
        ownsTables: ["public.orders"],
        viewsFunctions: ["public.v_order_facts", "private.v_order_secret"],
      }),
      "src/modules/invoices/invoices.manifest.json": manifest("invoices", {
        ownsTables: ["public.invoices"],
        viewsFunctions: ["private.v_order_secret"],
      }),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/invoices/server/q.ts": "export const q = sql`select * from private.v_order_secret`;\n",
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("private Relation 'private.v_order_secret' ist in mehreren Modulen deklariert (invoices, orders)"));
    expect(f).toContainEqual(expect.stringContaining("private View 'private.v_order_secret' gehoert invoices, orders"));
    expect(f).toHaveLength(2);
  });

  it("viewsFunctions kann fremde Basistabellen nicht als Lesenaht autorisieren", () => {
    const root = repo({
      ...goodModule,
      "src/modules/invoices/invoices.manifest.json": manifest("invoices", {
        ownsTables: ["public.invoices"],
        viewsFunctions: ["public.orders", "private.customer_number_counters", "public.calculate_total"],
      }),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/invoices/server/q.ts": [
        "export const q = sql`",
        "  SELECT * FROM public.orders o",
        "  JOIN private.customer_number_counters c ON c.tenant_id = o.tenant_id",
        "`;",
      ].join("\n"),
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht4] src/modules/invoices/server/q.ts:2: Tabelle 'public.orders' gehoert nicht zu Modul 'invoices'"));
    expect(f).toContainEqual(expect.stringContaining("[naht4] src/modules/invoices/server/q.ts:3: Tabelle 'private.customer_number_counters' gehoert nicht zu Modul 'invoices'"));
    expect(f).toHaveLength(2);
  });

  it("ownsTables kann private Views oder Funktionsaufrufe nicht als Eigentum tarnen", () => {
    const root = repo({
      ...goodModule,
      "src/modules/invoices/invoices.manifest.json": manifest("invoices", {
        ownsTables: ["public.invoices", "private.v_order_secret", "private.prepare_order_v1"],
      }),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/invoices/server/q.ts": "export const q = sql`select * from private.v_order_secret; select * from private.prepare_order_v1()`;\n",
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("ownsTables 'private.v_order_secret' ist eine View"));
    expect(f).toContainEqual(expect.stringContaining("private Funktion 'private.prepare_order_v1' gehoert kein Modul"));
  });

  it("Fremdtabelle direkt oder undeklarierte View = FAIL", () => {
    const root = repo({
      ...goodModule,
      "src/modules/invoices/invoices.manifest.json": manifest("invoices", { ownsTables: ["public.invoices"] }),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/invoices/server/q.ts": [
        "export const q = sql`",
        "  SELECT * FROM public.orders o",
        "  JOIN public.v_customer_facts c ON c.id = o.customer_id",
        "  DELETE FROM public.invoices WHERE 1=0;",
        "`;",
      ].join("\n"),
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht4] src/modules/invoices/server/q.ts:2: Tabelle 'public.orders' gehoert nicht zu Modul 'invoices'"));
    expect(f).toContainEqual(expect.stringContaining("[naht4] src/modules/invoices/server/q.ts:3: View 'public.v_customer_facts' ist in keinem Manifest"));
    expect(f).toHaveLength(2);
  });
});

describe("S1 Naht 5 — UI-Vertrag (verworfene Stationsband-Bausteine), shrink-only", () => {
  it("verworfener Baustein/Text in Datei ausserhalb der Baseline = FAIL", () => {
    const root = repo({
      "src/app/page.tsx": `import { ${NAV} } from "@/x";\nexport default () => <button>${OPEN_TEXT}</button>;\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining(`[naht5] src/app/page.tsx:1: Baustein '${NAV}'`));
    expect(f).toContainEqual(expect.stringContaining(`[naht5] src/app/page.tsx:2: Text '${OPEN_TEXT}'`));
  });

  it("Baseline-Datei ist erlaubt; leere Baseline-Eintraege und Wachstum gegen Basis = FAIL", () => {
    const base = repo({ [BASELINE_PATH]: JSON.stringify({ uiContract: { allowedLegacyFiles: ["src/legacy/a.tsx"] } }) });
    const root = repo({
      "src/legacy/a.tsx": `export const A = ${STRIP};\n`,
      "src/legacy/b.tsx": `export const B = ${BAR};\n`,
      [BASELINE_PATH]: JSON.stringify({ uiContract: { allowedLegacyFiles: ["src/legacy/a.tsx", "src/legacy/b.tsx", "src/legacy/gone.tsx"] } }),
    });
    const f = findingsOf(root, { baseBaselinePath: path.join(base, BASELINE_PATH) });
    expect(f).toContainEqual(expect.stringContaining("'src/legacy/gone.tsx' hat keine Treffer mehr"));
    expect(f).toContainEqual(expect.stringContaining("'src/legacy/b.tsx' neu in allowedLegacyFiles"));
    expect(f).toContainEqual(expect.stringContaining("'src/legacy/gone.tsx' neu in allowedLegacyFiles"));
    expect(f.filter((x) => x.includes("src/legacy/a.tsx"))).toEqual([]);
  });

  it("--update schreibt exakt die Trefferliste; danach gruen, Loeschung der Altlast bleibt gruen nur mit Baseline-Pflege", () => {
    const root = repo({ "src/legacy/a.tsx": `export const A = ${TOGGLE};\n` });
    expect(writeBaseline(root)).toEqual(["src/legacy/a.tsx"]);
    expect(findingsOf(root)).toEqual([]);
    rmSync(path.join(root, "src/legacy/a.tsx"));
    expect(findingsOf(root)).toEqual([expect.stringContaining("'src/legacy/a.tsx' hat keine Treffer mehr")]);
  });
});

describe("S1 Naht 6 — AGENTS.md verweist auf die Bauanleitung", () => {
  it("fehlender Verweis = FAIL", () => {
    const root = repo({ "AGENTS.md": "nichts\n" });
    expect(findingsOf(root)).toEqual([expect.stringContaining("[naht6] AGENTS.md: Verweis auf ARCHITEKTUR_MODULE_PATH1.md fehlt")]);
  });
});

describe("S1 Naht 7 — KR-00G-Referenzattribute bleiben source-gelockt", () => {
  it("akzeptiert exakt die 225 gelockten Importziele und vier engen Attributzeilen", () => {
    expect(findingsOf(repo(kr00gReferenceFixture()))).toEqual([]);
  });

  it("weist jede spaetere Datei unter der breiten docs/module-Ausnahme ab", () => {
    const root = repo({ ...kr00gReferenceFixture(), "docs/module/unlocked.md": "not locked\n" });
    expect(findingsOf(root)).toContainEqual(expect.stringContaining("docs/module/unlocked.md: von docs/module/** erfasst, aber nicht im KR-00G-Source-Lock"));
  });

  it("weist fehlende gelockte Dateien und unvollstaendige Attribute ab", () => {
    const files = kr00gReferenceFixture();
    delete files["docs/module/reference-000.md"];
    files[".gitattributes"] = `${KR00G_REFERENCE_ATTRIBUTE_LINES.slice(0, -1).join("\n")}\n`;
    const f = findingsOf(repo(files));
    expect(f).toContainEqual(expect.stringContaining("docs/module/reference-000.md: source-gelockter KR-00G-Import fehlt"));
    expect(f).toContainEqual(expect.stringContaining(`${KR00G_REFERENCE_ATTRIBUTE_LINES.at(-1)}' exakt einmal erwartet, gefunden 0`));
  });

  it("scannt auch node_modules unter docs/module und verbietet breitere Attributregeln", () => {
    const files: Record<string, string> = {
      ...kr00gReferenceFixture(),
      "docs/module/node_modules/hidden.md": "must not be hidden\n",
    };
    files[".gitattributes"] += "docs/** -text\n";
    const f = findingsOf(repo(files));
    expect(f).toContainEqual(expect.stringContaining("docs/module/node_modules/hidden.md: von docs/module/** erfasst"));
    expect(f).toContainEqual(expect.stringContaining("nicht genehmigte breitere KR-00G-Attributregel 'docs/** -text'"));
  });

  it.each(["* -text -whitespace", "docs/**/*.md -text"])(
    "weist die tatsaechlich treffende Attributregel %s ab",
    (rule) => {
      const files = kr00gReferenceFixture();
      files[".gitattributes"] += `${rule}\n`;
      expect(findingsOf(repo(files))).toContainEqual(
        expect.stringContaining(`nicht genehmigte breitere KR-00G-Attributregel '${rule}'`),
      );
    },
  );

  it("weist doppelte Source-Lock-Ziele ab", () => {
    const files = kr00gReferenceFixture();
    const hash = "A".repeat(64);
    files[KR00G_SOURCE_LOCK_PATH] += `| duplicate.md | docs/module/reference-000.md | ${hash} | ${hash} | ${hash} | NONE |\n`;
    expect(findingsOf(repo(files))).toContainEqual(expect.stringContaining("doppeltes Repo-Ziel 'docs/module/reference-000.md'"));
  });

  it("weist Zaehldrift auch dann ab, wenn Datei und Lockzeile gemeinsam fehlen", () => {
    const files = kr00gReferenceFixture();
    delete files["docs/module/reference-000.md"];
    files[KR00G_SOURCE_LOCK_PATH] = files[KR00G_SOURCE_LOCK_PATH]
      .split("\n")
      .filter((line) => !line.includes("| docs/module/reference-000.md |"))
      .join("\n");
    const f = findingsOf(repo(files));
    expect(f).toContainEqual(expect.stringContaining("224 eindeutige Ziele, erwartet 225"));
    expect(f).toContainEqual(expect.stringContaining("221 docs/module-Ziele, erwartet 222"));
  });

  it("weist jedes unerwartete docs/project-Ziel ab", () => {
    const files: Record<string, string> = {
      ...kr00gReferenceFixture(),
      "docs/project/unexpected.md": "unexpected\n",
    };
    const hash = "A".repeat(64);
    files[KR00G_SOURCE_LOCK_PATH] += `| unexpected-source.md | docs/project/unexpected.md | ${hash} | ${hash} | ${hash} | NONE |\n`;
    expect(findingsOf(repo(files))).toContainEqual(expect.stringContaining("unerwartetes docs/project-Ziel 'docs/project/unexpected.md'"));
  });
});

describe("S1 Naht 7 — aktive Live-Linie isoliert Altquellen physisch", () => {
  it("akzeptiert den vollstaendigen Archivbaum mit genau einer engen Attributregel", () => {
    expect(findingsOf(repo(liveArchiveFixture()))).toEqual([]);
  });

  it("weist jede Altquelle im aktiven docs/module-Baum ab", () => {
    const root = repo({ ...liveArchiveFixture(), "docs/module/reintroduced.md": "legacy\n" });
    expect(findingsOf(root)).toContainEqual(expect.stringContaining("Altquelle im aktiven docs/module-Baum"));
  });

  it("weist ein unvollstaendiges Archiv und eine fehlende Archivregel ab", () => {
    const files = liveArchiveFixture();
    delete files[`${LEGACY_ARCHIVE_ROOT}/fixture-000.md`];
    files[".gitattributes"] = "";
    const findings = findingsOf(repo(files));
    expect(findings).toContainEqual(expect.stringContaining("mindestens"));
    expect(findings).toContainEqual(expect.stringContaining("exakt einmal erwartet, gefunden 0"));
  });
});

describe("S1 — echtes Repo", () => {
  it("der aktuelle Stand haelt alle Naehte (Baseline = Altlasten der Kill-Liste)", () => {
    expect(runModuleGates(process.cwd()).findings).toEqual([]);
  }, 60_000);
});

describe("S1 Red-Team-Fixes (unabhaengige Pruefung 2026-09-06)", () => {
  it("P0: Ordner build/ oder out/ unter src werden gescannt (kein Namens-Skip in der Tiefe)", () => {
    const root = repo({
      ...goodModule,
      "src/modules/invoices/invoices.manifest.json": manifest("invoices"),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/invoices/build/leak.ts": `${IMP} { readOrder } from "../../orders/server/readOrder";\n`,
      "src/app/out/leak.ts": `${IMP} { readOrder } from "@/modules/orders/server/readOrder";\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/modules/invoices/build/leak.ts:1: Tiefimport"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/out/leak.ts:1: Tiefimport"));
  });

  it("P0: Symlink aus dem Repo heraus = FAIL, Symlink innerhalb wird gescannt", () => {
    const outside = mkdtempSync(path.join(tmpdir(), "s1-outside-"));
    temps.push(outside);
    writeFileSync(path.join(outside, "leak.ts"), `${IMP} { x } from "@/modules/orders/server/readOrder";\n`);
    const root = repo({ ...goodModule, "src/inner/real.ts": `${IMP} { x } from "@/modules/orders/server/readOrder";\n` });
    try {
      symlinkSync(outside, path.join(root, "src/app/vendor"), "junction");
      symlinkSync(path.join(root, "src/inner"), path.join(root, "src/app/linked"), "junction");
    } catch {
      return; // Symlinks auf diesem System nicht erlaubt — Test nicht aussagekraeftig, nicht gruenwaschen
    }
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/vendor: Symlink zeigt aus dem Repo heraus"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/linked/real.ts:1: Tiefimport"));
  });

  it("P1: public/index, export * as, Template-Literal, vi.importActual werden erkannt", () => {
    const root = repo({
      ...goodModule,
      "src/modules/orders/public/index.ts": "export const y = 1;\n",
      "src/app/a.ts": `${IMP} { y } from "@/modules/orders/public/index";\n`,
      "src/app/b.ts": `${EXP} * as ns from "@/modules/orders/server/readOrder";\n`,
      "src/app/c.ts": `const m = await ${IMP}(\`@/modules/orders/server/readOrder\`);\n`,
      "src/app/d.test.ts": `const real = await vi.${["import", "Actual"].join("")}("@/modules/orders/server/readOrder");\n`,
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht1] src/modules/orders/public: Ordner 'public/' verboten"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/a.ts:1: Tiefimport '@/modules/orders/public/index'"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/b.ts:1: Tiefimport"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/c.ts:1: Tiefimport"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] src/app/d.test.ts:1: Tiefimport"));
  });

  it("P1: export * in public.ts verboten; fremde tsconfig-Aliase verboten", () => {
    const root = repo({
      ...goodModule,
      "src/modules/orders/public.ts": `${EXP} * from "./server/readOrder";\n`,
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@/*": ["./src/*"], "~/*": ["./src/*"] } } }),
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht1] src/modules/orders/public.ts: 'export * from' verboten"));
    expect(f).toContainEqual(expect.stringContaining("[naht1] src/modules/orders/public.ts: exportiert 'readOrder' nicht"));
    expect(f).toContainEqual(expect.stringContaining("[naht2] tsconfig.json: paths '~/*'"));
    expect(f.filter((x) => x.includes("paths '@/*'"))).toEqual([]);
  });

  it("P1: ownsTables eindeutig; Supabase .from('tabelle'), \"public\".\"t\"-Quoting und .sql-Dateien werden geprueft; storage.from ist frei", () => {
    const root = repo({
      ...goodModule,
      "src/modules/invoices/invoices.manifest.json": manifest("invoices", { ownsTables: ["public.orders", "public.invoices"] }),
      "src/modules/invoices/public.ts": "export {};\n",
      "src/modules/invoices/server/q.ts": [
        'const a = supabase.from("customers").select("*");',
        'const b = supabase.storage.from("scans").upload(p, f);',
        'const c = sql`select * from "public"."customers"`;',
        'const d = supabase.from("invoices").select("*");',
      ].join("\n"),
      "src/modules/invoices/db/view.sql": "create view public.v_invoice_facts as select * from public.customers;\n",
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("ownsTables 'public.orders' gehoert bereits Modul"));
    expect(f).toContainEqual(expect.stringContaining("[naht4] src/modules/invoices/server/q.ts:1: Tabelle 'public.customers'"));
    expect(f).toContainEqual(expect.stringContaining("[naht4] src/modules/invoices/server/q.ts:3: Tabelle 'public.customers'"));
    expect(f).toContainEqual(expect.stringContaining("[naht4] src/modules/invoices/db/view.sql:1: Tabelle 'public.customers'"));
    expect(f.filter((x) => x.includes("scans") || x.includes("q.ts:4"))).toEqual([]);
  });

  it("P2: Ablage-Check trifft auch (orders)-Routen, Orders/ und lib/orders.ts", () => {
    const root = repo({
      ...goodModule,
      "src/app/(orders)/page.tsx": "export default () => null;\n",
      "src/components/Orders/Card.tsx": "export const Card = () => null;\n",
      "src/lib/orders.ts": "export const o = 1;\n",
      "src/lib/ordersLegacy/x.ts": "export const l = 1;\n",
    });
    const f = findingsOf(root).filter((x) => x.startsWith("[naht1]"));
    expect(f).toContainEqual(expect.stringContaining("src/app/(orders)/page.tsx: Fach 'orders'"));
    expect(f).toContainEqual(expect.stringContaining("src/components/Orders/Card.tsx: Fach 'orders'"));
    expect(f).toContainEqual(expect.stringContaining("src/lib/orders.ts: Fach 'orders'"));
    expect(f.filter((x) => x.includes("ordersLegacy"))).toEqual([]); // bewusst nicht (Spec: Fachname)
  });

  it("P2: kaputte Manifest-/Baseline-Strukturen ergeben Befunde statt Abstuerze", () => {
    const root = repo({
      "src/modules/a/a.manifest.json": "null",
      "src/modules/b/b.manifest.json": JSON.stringify({ moduleId: "b", version: "1.0.0", owner: "k", publicExports: 5, dependencies: "x", ownsTables: 7 }),
      "src/modules/b/public.ts": "export {};\n",
      [BASELINE_PATH]: JSON.stringify({ uiContract: { allowedLegacyFiles: "nope" } }),
    });
    const f = findingsOf(root);
    expect(f).toContainEqual(expect.stringContaining("[naht1] src/modules/a/a.manifest.json: $: erwartet object"));
    expect(f).toContainEqual(expect.stringContaining("[naht1] src/modules/b/b.manifest.json: $.publicExports: erwartet array"));
    expect(f).toContainEqual(expect.stringContaining("allowedLegacyFiles muss ein String-Array sein"));
  });
});
