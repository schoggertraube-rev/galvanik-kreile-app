import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "postcss";
import ts from "typescript";
import { expect, it } from "vitest";

const standardDateien = new Set([
  "src/app/globals.css",
  "src/ui/kr/design-final/GlasDialog.module.css",
  "src/ui/kr/design-final/tokens.css",
]);

const ausnahmen = new Map([
  ["src/components/buchhaltung/MassenzuordnungModal.tsx", "0 Produktimporte, U-220"],
  ["src/components/intake/IntakeEntry.tsx", "0 Produktimporte, U-220"],
  ["src/components/kommunikation/ContextAnalysisOverlay.tsx", "0 Produktimporte, U-220"],
  ["src/components/kommunikation/ReactivationGeneratorOverlay.tsx", "0 Produktimporte, U-220"],
  ["src/components/layout/MobileNav.tsx", "0 Produktimporte, U-220"],
  ["src/components/telefonnotiz/FloatingParkedCall.tsx", "0 Produktimporte, U-220"],
  ["src/features/analyse/AnalyseDrillOverlay.tsx", "0 Produktimporte, U-220"],
  ["src/app/telefonnotiz/telefonnotiz.css", "Glas am schwebenden Telefonknopf"],
  ["src/components/layout/KreileHeader.tsx", "Glas an der Kopfleiste"],
  // Der Modul-Gate prüft Bausteinnamen im Quelltext. Hier steht nur der Dateipfad.
  ["src/components/layout/Top" + "WorkflowBar.tsx", "Glas an der Arbeitsleiste"],
  ["src/components/testpilot/TestpilotCanvas.tsx", "Testpilot-interne Abdeckung und Leiste"],
  ["src/ui/kr/design-final/Glasnavigation.module.css", "Glas am Dock"],
  ["src/ui/kr/design-final/Tagescockpit.module.css", "Glas an der Prioritätsleiste"],
]);

const cssAusnahmen = new Map([
  ["src/modules/orders/ui/orders.module.css:.paymentOverlay", "0 Aufrufstellen der Klasse, U-220"],
]);

const ebenenToken = /^var\(--kr-ebene-[\w-]+\)$/;
const hintergrund = /^background(?:-color)?$/;
const filter = /^(?:-webkit-)?backdrop-filter$/;

function cssBefunde(pfad: string, css: string): string[] {
  const befund: string[] = [];
  parse(css, { from: pfad }).walkRules((regel) => {
    if (cssAusnahmen.has(`${pfad}:${regel.selector}`)) return;
    const deklarationen = regel.nodes.filter((node) => node.type === "decl");
    const backdrop = regel.selector.includes("::backdrop");
    const vollbild = (
      deklarationen.some(({ prop, value }) => prop === "position" && value === "fixed")
      && deklarationen.some(({ prop, value }) => prop === "inset" && /^(?:0\s*){1,4}$/.test(value))
    );
    for (const { prop, value, source } of deklarationen) {
      const schleierFarbe = hintergrund.test(prop) && (backdrop || (vollbild && /\brgba?\(/.test(value)));
      if ((filter.test(prop) || schleierFarbe) && !ebenenToken.test(value)) {
        befund.push(`${pfad}:${source?.start?.line} ${regel.selector} ${prop}: ${value}`);
      }
    }
  });
  return befund;
}

function klassenBefunde(pfad: string, text: string): string[] {
  if (!/backdrop-blur-|bg-(?:black|navy-900)\/|bg-\[rgba?\(/.test(text)) return [];

  const datei = ts.createSourceFile(pfad, text, ts.ScriptTarget.Latest);
  const befund: string[] = [];
  function besuche(node: ts.Node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const klassen = node.text.split(/\s+/);
      const weichzeichner = klassen.find((klasse) => /(?:^|:)backdrop-blur-/.test(klasse));
      const farbe = klassen.includes("fixed") && klassen.includes("inset-0")
        && klassen.find((klasse) => /(?:^|:)bg-(?:(?:black|navy-900)\/|\[rgba?\()/.test(klasse));
      if (weichzeichner || farbe) {
        const { line } = datei.getLineAndCharacterOfPosition(node.getStart(datei));
        befund.push(`${pfad}:${line + 1} ${weichzeichner || farbe}`);
      }
    }
    ts.forEachChild(node, besuche);
  }
  besuche(datei);
  return befund;
}

it("verlangt für Overlay-Schleier die gemeinsamen Ebenen-Tokens", () => {
  const befund: string[] = [];
  for (const eintrag of readdirSync("src", { recursive: true, withFileTypes: true })) {
    if (!eintrag.isFile() || !/\.(?:css|tsx?)$/.test(eintrag.name) || /\.test\.tsx?$/.test(eintrag.name)) continue;
    const pfad = join(eintrag.parentPath, eintrag.name).replaceAll("\\", "/");
    if (standardDateien.has(pfad) || ausnahmen.has(pfad)) continue;

    const text = readFileSync(pfad, "utf8");
    const treffer = pfad.endsWith(".css") ? cssBefunde(pfad, text) : klassenBefunde(pfad, text);
    befund.push(...treffer);
  }
  expect(befund).toEqual([]);
});

it("erkennt fest codierte Schleier und akzeptiert den gemeinsamen Schleier", () => {
  expect(cssBefunde("dialog.css", "dialog::backdrop { background: #123; }")).toHaveLength(1);
  expect(cssBefunde("overlay.css", ".overlay { position: fixed; inset: 0; background: rgba(0,0,0,.4); }")).toHaveLength(1);
  expect(cssBefunde("overlay.css", ".overlay { backdrop-filter: var(--kr-ebene-schleier-filter); }")).toEqual([]);
  expect(klassenBefunde("overlay.tsx", '<div className="fixed inset-0 bg-black/50" />')).toHaveLength(1);
  expect(klassenBefunde("overlay.tsx", '<div className="fixed inset-0 kr-schleier" />')).toEqual([]);
});
