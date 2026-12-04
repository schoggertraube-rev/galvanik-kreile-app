// Vorlagen-Abgleich: node scripts/quality/vorlage-abgleich.mjs <ansicht>
// Prüft die Beschriftungen der Owner-Vorlage (texte.json), auch mit gebundenem Teilnamen.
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
const dateien = new Map();
function datei(pfad) {
  if (!dateien.has(pfad)) dateien.set(pfad, readFileSync(pfad, "utf8"));
  return dateien.get(pfad);
}

// Beispielwerte aus der unveränderten Vorlage prüfen wir am gebundenen Formatter.
// Der Wortlaut muss exakt stimmen und der Formatter muss im zugehörigen Bedienelement stehen.
// Auch diese Anforderungen bleiben im Nenner. Eine fehlende Bindung lässt die Prüfung rot.
function katalogtext(pfad, name, eingabe) {
  const regel = new RegExp("\\b" + name + ":\\s*\\((\\w+):\\s*string\\)\\s*=>\\s*\x60([^\x60]+)\x60");
  const treffer = datei(pfad).match(regel);
  if (!treffer) return null;
  const platzhalter = "$" + "{" + treffer[1] + "}";
  if (!treffer[2].includes(platzhalter)) return null;
  return treffer[2].replaceAll(platzhalter, eingabe);
}

function auftragsBeschriftung(text) {
  const karte = "src/modules/orders/ui/OrderCardView.tsx";
  const original = "src/modules/orders/ui/OrderStationAttachmentPanel.tsx";
  const menge = /^(.+): (Gutmenge|Nacharbeit) (einstellen|erhöhen|verringern)$/u.exec(text);
  if (menge) {
    const [, teil, gruppe, aktion] = menge;
    const gut = gruppe === "Gutmenge";
    const { feld, format } = {
      einstellen: { feld: "set", format: gut ? "setGood" : "setRework" },
      erhöhen: { feld: "mehr", format: gut ? "increaseGood" : "increaseRework" },
      verringern: { feld: "weniger", format: gut ? "decreaseGood" : "decreaseRework" },
    }[aktion];
    const kopplung = new RegExp(
      '\\{key:"' + (gut ? "gut" : "nacharbeit") + '"[^}]*\\b' + feld + ":copy\\." + format + "\\b",
      "u",
    );
    const adapter = datei("src/app/orders/OrderCardAppAdapter.tsx");
    return katalogtext("src/ui/ordersCopy.ts", format, teil) === text
      && kopplung.test(datei(karte))
      && datei(karte).includes("aria-label={feld." + feld + "(item.name)}")
      && datei(karte).includes("onSubmit(item.id,{...menge")
      && adapter.includes("speichereTeilmengen(itemId, { teilmeldung })")
      && adapter.includes("setOrderItemFinishedAction(input)");
  }
  const labels = [
    [/^Bild (.+) groß ansehen$/u, "showImage", karte, "aria-label={ORDER_CARD_TEMPLATE_COPY.showImage(photo.part)}"],
    [/^Foto zu (.+) hinzufügen$/u, "addPhoto", karte, "aria-label={ORDER_CARD_TEMPLATE_COPY.addPhoto(item.name)}"],
    [/^Foto zu (.+) aufnehmen$/u, "takePhoto", original, "aria-label={fotoAufnahme ? ORDER_CARD_TEMPLATE_COPY.takePhoto(selectedItem.name)"],
    [/^(.+): Ausschuss einstellen$/u, "setScrap", karte, "aria-label={copy.setScrap(item.name)}"],
    [/^(.+): Ausschuss erhöhen$/u, "increaseScrap", karte, "aria-label={copy.increaseScrap(item.name)}"],
    [/^(.+): Ausschuss verringern$/u, "decreaseScrap", karte, "aria-label={copy.decreaseScrap(item.name)}"],
  ];
  for (const [muster, formatter, komponente, bindung] of labels) {
    const match = muster.exec(text);
    if (match) {
      return katalogtext("src/ui/ordersCopy.ts", formatter, match[1]) === text &&
        datei(komponente).includes(bindung);
    }
  }
  return undefined;
}

function werkstattBeschriftung(text) {
  const teileansicht = /^Teileansicht · (.+)$/u.exec(text);
  // In der Vorlage steht die Teilebezeichnung im Teilezugang, im Erstblick neben der Frist.
  const teilezugang = /^#cards > article:nth-of-type\(\d+\) > div:nth-of-type\(2\) > button > span > span:nth-of-type\([12]\)$/u;
  const teilname = Object.values(texte).some(e =>
    e?.wortlaut === text && e.art === "node" && teilezugang.test(e.selektor)
  );
  if (!teileansicht && !teilname) return undefined;
  const route = datei("src/app/warendurchlauf/page.tsx");
  const ansicht = datei("src/modules/werkstatt/ui/WerkstattView.tsx");
  const kachel = datei("src/ui/kr/design-final/Arbeitsliste.tsx");
  const teilGebunden = route.includes("name: erstesTeil.name") && ansicht.includes("const part = order.erstesTeil;");
  if (teilname) {
    return teilGebunden && /const teilezeile = part && \[[^\]]*\bpart\.name\b/u.test(ansicht) &&
      ansicht.includes("spezifikation: teilezeile") && kachel.includes("{eintrag.spezifikation}");
  }
  return teilGebunden && katalogtext("src/ui/werkstattCopy.ts", "partView", teileansicht[1]) === text &&
    ansicht.includes("aria-label={WORKSHOP_TEMPLATE_COPY.partView(part.name)}") &&
    ansicht.includes("ports.onOpenOrder(order.id, undefined, part.id)");
}

const gebundenerText = { auftrag: auftragsBeschriftung, werkstatt: werkstattBeschriftung }[ansicht];
const fehlt = soll.filter((t) => !(gebundenerText?.(t) ?? src.includes(t)));
const prozent = Math.round((100 * (soll.length - fehlt.length)) / Math.max(1, soll.length));
console.log(`${ansicht}: ${soll.length - fehlt.length}/${soll.length} = ${prozent} %`);
for (const t of fehlt) console.log("FEHLT: " + t);
for (const t of dyn.filter((t) => !src.includes(t)))
  console.log("DYNAMISCH (Muster mit echter Quelle bauen, Namen NIE hartcodieren): " + t);
process.exit(fehlt.length ? 1 : 0);
