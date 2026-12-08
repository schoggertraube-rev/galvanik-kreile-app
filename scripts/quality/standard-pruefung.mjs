// Standard-Prüfung (Gesetz G22, Owner 06.12.2026): Für jeden app-weiten Weg gibt es genau einen Baustein.
// Sperrt NEUE Eigenbauten in gestagten Dateien; Bestand wird gemeldet, nicht gesperrt (er wird über BAU.md abgelöst).
//   node scripts/quality/standard-pruefung.mjs            → Commit-Hook (gestagte Dateien)
//   node scripts/quality/standard-pruefung.mjs --bericht  → ganzer Bestand (src, ohne Tests)
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const bericht = process.argv.includes("--bericht");
const REGELN = [
  { weg: "Kamera öffnen", standard: "ui/kr/Kamera (bzw. bis dahin IntakeCaptureDialog/HandyTeilegalerie)",
    muster: /navigator\.mediaDevices\.getUserMedia|capture="(environment|user)"/, erlaubt: [/ui\/kr\/Kamera\.tsx$/, /IntakeCaptureDialog\.tsx$/, /HandyTeilegalerie\.tsx$/, /OrderScannerDialog\.tsx$/] },
  { weg: "Dialog/Overlay", standard: "ui/kr/design-final/GlasDialog",
    muster: /<dialog\b|\.showModal\(/, erlaubt: [/ui\/kr\/design-final\/GlasDialog\.tsx$/, /ui\/kr\/Dialog\.tsx$/] },
  { weg: "Scanner", standard: "components/layout/OrderScannerDialog (ein Auflöser)",
    muster: /BarcodeDetector|jsQR|zxing/, erlaubt: [/OrderScannerDialog\.tsx$/, /types\/hardware\.ts$/] },
  { weg: "Suche", standard: "modules/suche (SearchDialog → searchTenant)",
    muster: /\b(searchTenant|GlobalSearch)\b/, erlaubt: [/modules\/suche\//, /components\/layout\/(GlobalSearch|GlobalSearchAIResult|KreileHeader|KreileAppShell|OrderScannerDialog)\.tsx$/, /app\/actions\/search\.actions\.ts$/, /lib\/offline\/searchDeviceStand\.ts$/] },
  { weg: "Betrag formatieren", standard: "lib/domain/formatEuro",
    muster: /Intl\.NumberFormat\(|toLocaleString\([^)]*EUR/, erlaubt: [/lib\/domain\/formatEuro\.ts$/] },
  { weg: "Datum formatieren", standard: "lib/domain/formatDatum (anlegen, bis dahin keine neuen Streustellen)",
    muster: /toLocaleDateString\(|Intl\.DateTimeFormat\(/, erlaubt: [/lib\/domain\/formatDatum\.ts$/] },
  { weg: "Mock-Daten", standard: "keine — nur fixtures/ und Tests",
    muster: /from "@\/lib\/mockData"/, erlaubt: [] },
];
const istTest = (p) => /__tests__|\.test\.|^src\/test\//.test(p);
const dateien = (bericht ? git("ls-files", "src") : git("diff", "--cached", "--name-only", "--diff-filter=AM", "--", "src"))
  .split(/\r?\n/).filter((p) => p && /\.(tsx?|css)$/.test(p) && !istTest(p));
let neu = 0, bestand = 0;
for (const r of REGELN) {
  const treffer = dateien.filter((p) => !r.erlaubt.some((e) => e.test(p)) && existsSync(p) && r.muster.test(readFileSync(p, "utf8")));
  if (!treffer.length) continue;
  const istNeu = !bericht && treffer.some((p) => { try { return !r.muster.test(git("show", "HEAD:" + p)); } catch { return true; } });
  (istNeu ? neu++ : bestand++);
  console.log(`${istNeu ? "GESPERRT" : "BESTAND"} · ${r.weg} → Standard: ${r.standard}`);
  for (const p of treffer) console.log("  - " + p);
}
if (neu) { console.log("\nNeuer Eigenbau eines app-weiten Wegs (Gesetz G22). Standard aus _review/STANDARDS.md übernehmen oder dort als Ersetzung vorschlagen."); process.exit(1); }
if (bericht && !neu && !bestand) console.log("Keine Abweichung von den Standards.");
