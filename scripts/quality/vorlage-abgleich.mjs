// Vorlagen-Abgleich: node scripts/quality/vorlage-abgleich.mjs <ansicht>
// Prüft, ob alle statischen Beschriftungen der Owner-Vorlage (texte.json) im Code stehen.
// Beispieldaten (Zeilen mit Ziffern) sind ausgenommen — die dürfen NIE im Code stehen.
// Exit 0 = 100 %, Exit 1 = Lücken (werden einzeln als FEHLT gelistet).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ansicht = process.argv[2];
if (!ansicht) { console.error("Aufruf: node scripts/quality/vorlage-abgleich.mjs <ansicht>"); process.exit(2); }
const base = "_review/quellen/design_final/2026-11-25_2050/ansichten";
const texte = JSON.parse(readFileSync(join(base, ansicht, "texte.json"), "utf8"));

let src = "";
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else if (/\.(tsx?|css)$/.test(f)) src += readFileSync(p, "utf8") + "\n";
  }
};
walk("src");

const alle = [...new Set(Object.values(texte)
  .filter((v) => v && typeof v.wortlaut === "string")
  .map((v) => v.wortlaut)
  .filter((t) => t.length > 3 && t.length < 60 && !/\d/.test(t)))].sort();
// Beispielkundennamen/-marker der Vorlage: solche Zeilen sind dynamische Inhalte.
// Sie werden als Muster mit echter Datenquelle gebaut - NIE wortgleich hartcodieren.
const istDynamisch = (t) => /\b(Nord|Süd|Ost|West|Berg|Mitte|Beispiel\w*|Verchromen|Vernickeln|Verzinken)\b/.test(t);
const soll = alle.filter((t) => !istDynamisch(t));
const dyn = alle.filter(istDynamisch);
const fehlt = soll.filter((t) => !src.includes(t));
const prozent = Math.round((100 * (soll.length - fehlt.length)) / Math.max(1, soll.length));
console.log(`${ansicht}: ${soll.length - fehlt.length}/${soll.length} = ${prozent} %`);
for (const t of fehlt) console.log("FEHLT: " + t);
for (const t of dyn.filter((t) => !src.includes(t)))
  console.log("DYNAMISCH (Muster mit echter Quelle bauen, Namen NIE hartcodieren): " + t);
process.exit(fehlt.length ? 1 : 0);
