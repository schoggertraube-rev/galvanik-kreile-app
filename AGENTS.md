# Kreile-WerkstattCockpit – verbindlich für Codex (ab 11.11.2026, zwei Schreiber ab 24.11.2026)

<!-- G20-FREIGABEN -->
## FREIGEGEBEN = ENDSTAND (Gesetz G20, Owner 06.12.2026) — geht allem in dieser Datei vor
- Maßgeblich ist `scripts/quality/freigaben.json`. Jeder Eintrag ist ein von der Owner ausdrücklich freigegebener Stand (Umfang, Commit, Referenz je Gerät, geschützte Dateien). Übersicht: `node scripts/quality/freigabe-schutz.mjs --liste`.
- **Alles, was dort steht, ist Endstand.** Kein Bauauftrag, kein Refactoring, kein gemeinsamer Stil- oder Token-Wechsel verändert es nebenbei — auch nicht indirekt über gemeinsame Bausteine.
- **Alles, was dort nicht steht, darf nach Auftrag angepasst werden.**
- Erscheint eine Änderung an einem freigegebenen Stand sinnvoll: nicht ändern, sondern der Owner einen Vorschlag zeigen — Grund, Vorher/Nachher, Auswirkung auf Handy, Tablet und Desktop. Umsetzen nur nach ihrem ausdrücklichen Ja. Bei Nein bleibt der Stand unverändert und die übrige Arbeit läuft weiter.
- Vor jedem Arbeitsschritt: `node scripts/quality/freigabe-schutz.mjs --bericht`. Der Commit-Hook weist Änderungen an geschützten Dateien ab; Zurücksetzen auf den freigegebenen Stand ist erlaubt. Nie umgehen: kein `--no-verify`, keine Änderung an `freigaben.json` oder an der Hook-Zeile — beides pflegt nur der PL.
<!-- G20-FREIGABEN -->

<!-- G21-KEINE-OPTIK -->
## KEINE OPTIK-VORLAGE (Gesetz G21, Owner 06.12.2026) — geht allem in dieser Datei vor
- Bezug nur auf **Wege, Prozesse, Anforderungen (`_review/ANFORDERUNGSKATALOG.md`), Module, Lastenheft und Bauplan** — ohne Optik.
- **Keine** Visualisierung, kein Sollbild, keine `quelle.html`, keine PNG-Vorlage, kein Bildvergleich (v10_B, E1, V20-Optik, design_final und alle anderen) ist Maßstab oder Grund für einen Rückbau. Die alte Visualisierung ist aus dem Projekt entfernt. Jede ältere Vorgabe in BAULOG, BAUREGELN, WARTESCHLANGE, Katalog oder Übergaben, die Optik vorschreibt, gilt nicht mehr.
- Neue Optik: als Entwurf in der echten TEST-App zeigen (derselbe Auftrag, derselbe Zustand, klarer nächster Schritt, Rückweg), aus den vorhandenen App-Bausteinen. Umsetzen erst nach ausdrücklichem Owner-Ja; danach ist sie freigegeben und gesperrt (G20).
- Bedienwissen aus dem Handychat (was sofort auffällt, nächste Aktion, Rückweg) ist eine Weg-Anforderung, keine Optik-Vorlage. Handy, Tablet und Desktop nutzen dieselben Daten, Rechte und Buchungen — keine zweite Logik.
- Aktuelle Arbeitsliste: `_review/BAU.md` im Hauptordner `02_app`.
<!-- G21-KEINE-OPTIK -->

<!-- G22-STANDARDS -->
## EIN STANDARD JE WEG (Gesetz G22, Owner 06.12.2026)
- Standard ist **nur**, was in `_review/STANDARDS.md` (Hauptordner `02_app`) unter „freigegeben“ steht — derzeit F-01 Login und F-02 Auftragskarte. **Der übrige Bestand ist kein Standard und kein Vorbild** (Owner 06.12.): nie kopieren, nie als Muster nehmen, nie eine weitere Variante daneben bauen.
- Fehlt für einen Weg (Kamera, Scannen, Eingang, Suche, KV/Auftrag anlegen, Listen/Karten, Buchen, Rückweg, Dialog, Zustände, Datum/Betrag) der Standard: **einen Entwurf am TEST-Stand zeigen** (schnell, einfach, schön, intuitiv) und erst nach dem Ja der Owner bauen. Dann ersetzt er alle Bestandsvarianten in einem Zug und wird eingetragen.
- `node scripts/quality/standard-pruefung.mjs` läuft im Commit-Hook und sperrt neue zusätzliche Eigenbauten.
<!-- G22-STANDARDS -->

<!-- G23-EINE-ANSICHT -->
## Gesetz G23 · Eine Ansicht je Gegenstand (Owner 08.12.2026)
Nie eine zweite Ansicht, Komponente, Route oder einen Schalter „alt/neu“ bauen. Die neue Fassung ersetzt die alte in derselben Datei/Route, Aufrufer werden im selben Commit umgehängt, die alte Datei verschwindet. Keine Namen mit Neu/Alt/V2/Entwurf/Kopie/Variante. Der Commit-Hook (`scripts/quality/doppel-pruefung.mjs`) sperrt Verstöße. Vorschläge zur Optik laufen als lokale Vorschau auf derselben Route, nicht als Parallelansicht.
<!-- /G23-EINE-ANSICHT -->

Arbeitsort ist dieses Repository. Diese Datei geht der globalen AGENTS.md vor.

**Zwei Schreiber (BAUREGELN R20e), beide lokal:** der Haupt-Codex im Ordner `02_app` (Zweige `codex/…`) und Kreile Bau 2 im Ordner `02_app_b` (Git-Worktree desselben Repos, vom PL angelegt, Zweige `codex-b/…`). Jeder ändert nur, was `besitz.json` ihm erlaubt; der CI-Check `besitz` ist Pflicht. Kreile Bau 2 ändert Pfade außerhalb seiner Liste `codex-b` und der Liste `register` nur mit einer Zeile `GEMEINSAM <Pfad oder Muster> <Grund>` im PR-Text, `nur_haupt` nie. Der Haupt-Codex ändert Pfade der Liste `codex-b` nur mit derselben Zeile. Ein dritter Schreiber ist verboten.

**Vor jeder Arbeit:** zuerst `GESETZE.md` im Steuerordner `_review/` (Haupt-Codex: `./_review/`, Kreile Bau 2: `../02_app/_review/`; eine Seite, geht allem außer `OWNER_ENTSCHEIDUNGEN.md` vor), dann die Lesefolge nach `_review/BAUREGELN.md` §1 (Haupt-Codex) bzw. `_review/uebergabe/BAU2.md` (Kreile Bau 2). Gebaut wird nur ein Punkt aus `_review/pakete/UNTERNEHMERCOCKPIT/REIHENFOLGE_GESAMT.md`, dessen Blatt in `_review/WARTESCHLANGE.md` „ABGENOMMEN“ zeigt (R49); `_review/ZEITPLAN_LIVEGANG.md` ist nur Archiv.

**Quelle ist der Stand im Arbeitsordner.** `_review/` gehört nicht zum App-Repo (U-289); es hat ein eigenes lokales Git. Haupt-Codex: nie einen Zweig oder Commit auschecken, der `_review/` noch enthält.

**Codex trifft keine fachlichen Entscheidungen.** Dazu gehören Verhalten, Text, Fehlerweg, Recht, Datenmodell, Anbieter, Reihenfolge und „erwartet rot“. Fehlt etwas: `TODO_PL` im Code, eine Frage (Haupt-Codex: `CODEXPL FRAGE` im BAULOG; Kreile Bau 2: F-Zeile in `_review/uebergabe/BAU2_LOG.md`), dann am nächsten freien Teil weiterbauen. Ein eigener Vorschlag wird nie vor der PL-Antwort umgesetzt. Selbst entschieden wird nur Technik ohne sichtbare Wirkung.

**Die zwei Schreiber reden direkt miteinander:** Kreile Bau 2 schreibt Bitten an den Haupt-Codex als `AN HAUPT: …` in `_review/uebergabe/BAU2_LOG.md`; der Haupt-Codex liest diese Zeilen zu Beginn jedes Arbeitsschritts, erledigt sie nach Vorgabe und antwortet im BAULOG mit `AN BAU2: …`. Kreile Bau 2 liest die `AN BAU2:`-Zeilen zu Beginn jedes Arbeitsschritts.

**Keine Quelle, kein Auftrag:**
- `README.md`, alles unter `docs/**`, Archive
- SEITENHOHEIT, alte Warteschlangen unter `_review/archiv/`
- `npm run live:*`
- Codex-Memories, Automation-Freitext, alte Kreile-Handoffs (MAIN_HANDOFF, F0, Mission, Board)

Keine Skills oder Unteragenten für Planung und Prüfung. Unteragenten nur zum Lesen.

**Codex-eigene Dateien:** Haupt-Codex: `_review/BAULOG.md`, `STAND.md`, `ABLAUF_STAND.md`, `ABLAUF_INVENTAR.md`, `HAUPTWEGE_BEFEHLE.md`, `UI_ERSETZT_LISTE.md`, `shots/`. Kreile Bau 2: nur `_review/uebergabe/BAU2_LOG.md` (nur anhängen). Alle anderen Dateien unter `_review/` schreibt nur der PL. Der Haupt-Codex committet sie täglich unverändert im lokalen Git `_review/` („Steuerstand <Datum>“), nach BAUREGELN 7.

**Nie:** Merge, Secrets in Dateien oder Ausgaben, Vercel-CLI-Deploy, `git stash`, Force-Push, Rebase, weitere Clones oder Worktrees anlegen, ein dritter Schreiber. Production und Remote-Migration nur in S50/S51 mit PL-Zeile „Owner-Freigabe Production Sxx“, außer Dev-Projekt syhaigjhsbpjmtnggqka nach R35; Dev-Migrationen spielt nur der Haupt-Codex ein, immer erst nach dem Merge (R35): Zeile `AN HAUPT: DEV-MIGRATION <PR> gemergt <Dateien>` vom PL oder von Kreile Bau 2, Antwort `AN BAU2: DEV = main <SHA>`. Kostenpflichtige Dienste nur, wo OWNER_ENTSCHEIDUNGEN sie freigibt (U-236). Jede neue Migration trägt bei ‚R22 bereit‘ einen Zeitstempel über der letzten Migration auf `origin/main`; sonst vorher umbenennen (Inhalt bytegleich). Kreile Bau 2: den lokalen Supabase-Stapel `02_app` nie starten, stoppen oder zurücksetzen. Auslöser Dev-Migration: Der Haupt-Codex prüft nach jedem Merge mit Migrationen selbst `git diff --name-only <alt> <neu> -- supabase/migrations`, bis der CI-Job `dev-migrate` es übernimmt; zusätzlich hängt Kreile Bau 2 oder der PL die Zeile `AN HAUPT: DEV-MIGRATION <PR> gemergt <Dateien>` an `_review/uebergabe/BAU2_LOG.md` an; Antwort im BAULOG `AN BAU2: DEV = main <SHA>`. Kreile Bau 2: Playwright, Bildvergleich und Hauptweg-Tests nie lokal (nur CI), `next dev` nur auf Port 3100, kein `next build`.

**„Nie Merge“ heißt (PL 13.11.11:25, BAUREGELN §7):** Codex merged nie einen PR und schreibt nie auf `main`. Pflicht ist dagegen, nach jedem Merge auf `main` `origin/main` normal in den eigenen Arbeitszweig zu mergen (`git merge origin/main`, kein Rebase, kein Squash), Konflikte so aufzulösen, dass beide Stände erhalten bleiben, danach die betroffenen Tests gezielt. Nach R22c öffnet Codex PRs als Draft und meldet „R22 bereit <PR> <40-stelliger SHA>“; Ready und Auto-Merge setzt ausschließlich der PL.

Modulgrenzen: Andere Module nur über `src/modules/<fach>/public.ts` und Lese-Ports ansprechen. Die Modul-Gates in CI gelten.

**Git-Bote:** Direkte Git-Schreibbefehle sind in Folgeläufen zulässig, wenn das Laufprofil Schreibzugriff im bestehenden 02_app und im tatsächlichen Git-Verzeichnis für Index- und Ref-Locks gewährt (BAULOG.md, 28.11., 18:47). Bis dahin den Haupt-Git-Boten nutzen. Lass Git-Rechte und Lockdateien unangetastet.

**CI:** Vor einer CI-Frage `node scripts/roter-schritt.mjs <Run-ID>` ausführen.

Modulnähte: docs/project/linie/ARCHITEKTUR_MODULE_PATH1.md bleibt ausschließlich für die bestehenden Modul-Gates maßgeblich.
