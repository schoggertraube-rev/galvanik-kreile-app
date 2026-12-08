// Freigabeschutz (Owner-Gesetz G20, 06.12.2026)
// Ein ausdrücklich freigegebener Stand ist Endstand: Kein späterer Commit verändert ihn nebenbei.
//   node scripts/quality/freigabe-schutz.mjs            → Commit-Hook: weist gestagte Änderungen an geschützten Dateien ab
//                                                         (Zurücksetzen auf den freigegebenen Stand ist immer erlaubt)
//   node scripts/quality/freigabe-schutz.mjs --bericht  → listet alle Abweichungen vom freigegebenen Stand (sperrt nicht)
//   node scripts/quality/freigabe-schutz.mjs --liste    → zeigt alle freigegebenen Stände mit ihren Dateien
// Register: scripts/quality/freigaben.json (Pflege nur durch den PL nach ausdrücklicher Owner-Freigabe).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
// true, wenn kein Unterschied besteht ("--quiet" muss VOR dem "--" stehen, sonst liest Git es als Pfad)
const gleich = (...args) => { try { execFileSync("git", ["diff", "--quiet", ...args], { stdio: "ignore" }); return true; } catch { return false; } };
const zeilen = (text) => text.split(/\r?\n/).map((z) => z.trim()).filter(Boolean);
const register = JSON.parse(readFileSync(new URL("./freigaben.json", import.meta.url), "utf8"));
const modus = process.argv.includes("--bericht") ? "bericht" : process.argv.includes("--liste") ? "liste" : "hook";
let treffer = 0;

// Basisprüfung: Ein Arbeitsstand, der eine Freigabe noch gar nicht enthält (alter Zweig, alter Worktree),
// trägt zwangsläufig die alte Fassung weiter. Solche Stände dürfen nicht committen, sondern erst aufsetzen.
if (modus !== "liste") {
  const enthaelt = (commit) => { try { execFileSync("git", ["merge-base", "--is-ancestor", commit, "HEAD"], { stdio: "ignore" }); return true; } catch { return false; } };
  const fehlend = register.freigaben.filter((f) => !enthaelt(f.commit));
  if (fehlend.length) {
    console.log(`BASIS VERALTET · HEAD ${git("rev-parse", "--short", "HEAD")} enthält freigegebene Stände nicht:`);
    for (const f of fehlend) console.log(`  - ${f.id} ${f.umfang} · freigegeben ${f.datum} · ${f.commit}`);
    console.log(`Erst auf den Integrationsstand aufsetzen: git rebase ${register.integrationszweig ?? "codex/integration-ost-eingang"}`);
    console.log("(Nicht in einem Worktree weiterbauen, der vor der Freigabe abgezweigt wurde.)");
    if (modus === "hook") process.exit(1);
    treffer += fehlend.length;
  }
}

for (const f of register.freigaben) {
  const basis = (datei) => f.basis_je_datei?.[datei] ?? f.commit;
  const erlaubt = new Set(f.aenderung_freigegeben ?? []);
  if (modus === "liste") {
    console.log(`${f.id} · ${f.umfang} · ${f.status} ${f.datum} · ${f.commit} · ${(f.geraete ?? []).join(", ")}`);
    for (const d of f.dateien) console.log(`  - ${d}${basis(d) !== f.commit ? ` (Stand ${basis(d)})` : ""}`);
    continue;
  }
  let betroffen;
  if (modus === "bericht") {
    betroffen = f.dateien.filter((d) => !gleich(basis(d), "--", d));
  } else {
    const gestaget = zeilen(git("diff", "--cached", "--name-only", "--", ...f.dateien));
    // erlaubt: Datei wird exakt auf den freigegebenen Stand zurückgesetzt, oder die Owner hat die Änderung freigegeben
    betroffen = gestaget.filter((d) => !erlaubt.has(d) && !gleich("--cached", basis(d), "--", d));
  }
  if (betroffen.length === 0) continue;
  treffer += betroffen.length;
  console.log(`${modus === "bericht" ? "ABWEICHUNG" : "GESPERRT"} · ${f.id} ${f.umfang} · freigegeben ${f.datum} · ${f.commit}`);
  for (const d of betroffen) console.log(`  - ${d} (freigegebener Stand: ${basis(d)})`);
}

// Hook-Hinweis (sperrt nicht): Abweichungen, die schon in einem früheren Commit stecken, nicht stillschweigend weitertragen
if (modus === "hook") {
  for (const f of register.freigaben) {
    const basis = (datei) => f.basis_je_datei?.[datei] ?? f.commit;
    const alt = f.dateien.filter((d) => !gleich("--cached", basis(d), "--", d));
    if (alt.length) {
      console.log(`HINWEIS · ${f.id} ${f.umfang}: weicht noch vom freigegebenen Stand ab (aus einem früheren Commit):`);
      for (const d of alt) console.log(`  - ${d} (freigegebener Stand: ${basis(d)}) → zurücksetzen oder der Owner vorschlagen`);
    }
  }
}

if (modus === "hook" && treffer > 0) {
  console.log("\nFreigegebene Stände sind Endstand und werden nicht nebenbei verändert (Gesetz G20).");
  console.log("Änderung zurücknehmen: git restore --staged --worktree --source=<freigegebener Stand> -- <datei>");
  console.log("Stattdessen der Owner einen Vorschlag zeigen: Grund, Vorher/Nachher, Auswirkung auf Handy, Tablet und Desktop.");
  process.exit(1);
}
if (modus === "bericht" && treffer === 0) console.log("Keine Abweichung von freigegebenen Ständen.");
