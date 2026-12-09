# Kreile-WerkstattCockpit – verbindlich für Codex (Stand 09.12.2026, ersetzt alle früheren Fassungen und alle R-/S-Regelverweise)

Arbeitsort ist dieses Repository. Diese Datei geht der globalen AGENTS.md vor.

**Vor jeder Arbeit genau zwei Dinge lesen:** `_review/GESETZE.md` (eine Seite) und `_review/BAU.md` (die eine aktuelle Linie: Regeln, Reihenfolge, Freigabeweg). Dazu den jeweils genannten Bauauftrag unter `_review/bauauftraege/` und die AN-Zeilen im BAULOG unterhalb der Zeile „SCHNITT 09.12“. Nichts anderes ist Auftrag – nicht `docs/**`, keine Archive, keine alten Warteschlangen, Pakete, BAUREGELN, WARTESCHLANGE oder ZEITPLAN-Dateien.

**Schreiber:** Haupt-Codex baut auf `codex/integration-ost-eingang` (keine Seitenzweige). Kreile Bau 2 arbeitet nach `_review/uebergabe/BAU2.md` auf `codex-b/*`; `besitz.json` und der CI-Check `besitz` gelten für beide (GEMEINSAM-Zeile bei fremden Pfaden). Ein dritter Schreiber ist verboten.

**Gesetze (maschinell geprüft, Details `_review/GESETZE.md` und `_review/STANDARDS.md`):**
- **G20** Freigegeben = Endstand (`scripts/quality/freigaben.json`; Hook sperrt; nie `--no-verify`, nie Register oder Hooks ändern).
- **G21** Keine alte Optik-Vorlage. Verbindliche Design-Quellen sind ausschließlich die vom Owner am Gerät freigegebenen Quellordner auf dem Desktop (`Lerninsel_Kreile_Arbeitsarchiv_2026-10-28`, je Thema im Bauauftrag genannt). Alles andere Alte ist keine Quelle.
- **G22** Ein Standard je Weg; Bestand ist kein Vorbild.
- **G23** Eine Ansicht je Gegenstand: Neues ersetzt Altes in derselben Datei/Route im selben Commit; keine Namen mit Neu/Alt/V2/Entwurf/Kopie/Variante; Hook sperrt.
- **P-01** Fehlendes nie erfinden: ausgegrauter Platzhalter „Kommt noch: <Name>“.

**Arbeiten ohne Stillstand:** Keine fachlichen Eigenentscheidungen (Verhalten, Texte, Fehlerwege, Datenmodell) – die stehen im Bauauftrag. Fehlt dort etwas Kleines: beste Annahme bauen und die Annahme in einer Meldezeile nennen. Ist ein Schritt gesperrt oder weicht die Quelle vom Repo ab: eine Zeile `AN PL: …` ins BAULOG, weiter mit dem nächsten Punkt der Reihenfolge. Keine Rückfragen, keine Prüfläufe über Hooks + Typen + betroffene Tests + einen Klickweg hinaus; Dev-Server-Zeiten sind keine Messwerte.

**Git und Produktion:** Codex merged nie auf `main` – das macht der PL. Nach jedem Merge auf `main`: `git merge origin/main` in den Arbeitszweig (kein Rebase, kein Squash). Push nach jedem Commit; ist Push gesperrt, Commit-SHA im BAULOG melden. Nie: Force-Push, Secrets in Dateien oder Ausgaben, Vercel-CLI-Deploy, neue Clones/Worktrees. Produktions-Datenbank fasst niemand manuell an: Migrationen liegen versioniert in `supabase/migrations/` (neue Datei immer mit Zeitstempel über der letzten auf `origin/main`) und werden ausschließlich vom Produktionsdeploy angewendet (`scripts/migrate-deploy.mjs`, Bauauftrag MIG-01).

**Modulgrenzen:** Andere Module nur über `src/modules/<fach>/public.ts` und Lese-Ports; die Modul-Gates in CI gelten. `_review/` gehört nicht zum App-Repo und wird nie committet.

<!-- G23-EINE-ANSICHT -->
## Gesetz G23 · Eine Ansicht je Gegenstand (Owner 08.12.2026)
Nie eine zweite Ansicht, Komponente, Route oder einen Schalter „alt/neu“ bauen. Die neue Fassung ersetzt die alte in derselben Datei/Route, Aufrufer werden im selben Commit umgehängt, die alte Datei verschwindet. Keine Namen mit Neu/Alt/V2/Entwurf/Kopie/Variante. Der Commit-Hook (`scripts/quality/doppel-pruefung.mjs`) sperrt Verstöße. Vorschläge zur Optik laufen als lokale Vorschau auf derselben Route, nicht als Parallelansicht.
<!-- /G23-EINE-ANSICHT -->
