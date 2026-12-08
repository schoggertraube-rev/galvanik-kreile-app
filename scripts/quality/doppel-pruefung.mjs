// Doppel-Prüfung (Gesetz G23, Owner 08.12.2026): Eine Ansicht je Gegenstand – die neue Fassung ersetzt die alte
// in derselben Datei/Route. Keine zweite Komponente, keine zweite Route, kein Stapeln „alt neben neu“.
//   node scripts/quality/doppel-pruefung.mjs            → Commit-Hook: sperrt neu hinzugefügte Doppel-Dateien
//   node scripts/quality/doppel-pruefung.mjs --bericht  → zeigt vorhandene Doppel im Bestand (sperrt nicht)
import { execFileSync } from "node:child_process";
import { basename, dirname } from "node:path";

const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const bericht = process.argv.includes("--bericht");
const istTest = (p) => /__tests__|\.test\.|\.stories\.|^src\/test\//.test(p);
const NEXT = /^(page|layout|loading|error|not-found|template|default|route)$/;
const istAnsicht = (p) => /^src\/(modules\/[^/]+\/ui|components|ui|app)\/.*\.tsx$/.test(p) && !istTest(p) && !NEXT.test(basename(p).replace(/\.tsx$/, ""));
const VERBOTEN = /(neu|alt|v\d|entwurf|kopie|legacy|old|new|copy|backup|tmp|final|vorschlag|variante)(?=[A-Z0-9_.-]|$)/i;
// Stamm: Dateiname ohne Endung, ohne Versions-/Varianten-Zusätze, ohne Geräte-Präfix
const stamm = (p) => basename(p).replace(/\.module\.css$|\.tsx?$/, "")
  .replace(/(Neu|Alt|V\d+|Entwurf|Kopie|Legacy|Old|New|Copy|Backup|Final|Vorschlag|Variante[A-Z]?)/g, "")
  .replace(/^(Handy|Tablet|Desktop|Mobile)/, "").toLowerCase();

const alle = git("ls-files", "src").split(/\r?\n/).filter(istAnsicht);
const neue = bericht ? [] : git("diff", "--cached", "--name-only", "--diff-filter=A", "--", "src").split(/\r?\n/).filter(istAnsicht);
const geloescht = bericht ? new Set() : new Set(git("diff", "--cached", "--name-only", "--diff-filter=D", "--", "src").split(/\r?\n/));
let treffer = 0;

if (bericht) {
  const gruppen = new Map();
  for (const p of alle) { const s = stamm(p); if (!s) continue; (gruppen.get(s) ?? gruppen.set(s, []).get(s)).push(p); }
  for (const [s, ps] of gruppen) if (ps.length > 1) { treffer++; console.log(`DOPPEL · ${s}`); ps.forEach((p) => console.log("  - " + p)); }
  const routen = new Map();
  for (const p of alle.filter((p) => /^src\/app\/.*\/page\.tsx$/.test(p))) { const r = dirname(p).replace(/^src\/app\/?/, "").toLowerCase().replace(/[-_]/g, "").replace(/\[[^\]]+\]/g, "[]"); if (!r) continue; (routen.get(r) ?? routen.set(r, []).get(r)).push(p); }
  for (const [r, ps] of routen) if (ps.length > 1) { treffer++; console.log(`DOPPEL-ROUTE · ${r}`); ps.forEach((p) => console.log("  - " + p)); }
  console.log(treffer ? `\n${treffer} Doppel im Bestand – werden über BAU.md ersetzt, nicht neu gestapelt.` : "Keine Doppel-Ansichten.");
  process.exit(0);
}

for (const p of neue) {
  const name = basename(p);
  if (VERBOTEN.test(name)) { treffer++; console.log(`GESPERRT · Varianten-/Versionsname: ${p}`); continue; }
  const s = stamm(p);
  const gleich = alle.filter((q) => q !== p && stamm(q) === s && !geloescht.has(q));
  if (gleich.length) { treffer++; console.log(`GESPERRT · zweite Ansicht zu „${s}“: ${p}`); gleich.forEach((q) => console.log("    bestehend: " + q + " (im selben Commit ersetzen oder löschen)")); }
}
if (treffer) {
  console.log("\nEine Ansicht je Gegenstand (Gesetz G23): neue Fassung ersetzt die alte in derselben Datei/Route – nicht daneben, nicht darüber.");
  console.log("Entweder die bestehende Datei ändern, oder sie im selben Commit löschen und alle Aufrufer umhängen.");
  process.exit(1);
}
