// @vitest-environment node

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

function pruefeSupabaseStarts(workflow: string) {
  const ohneWiederholung = workflow.match(/^[ \t]*\.\/node_modules\/\.bin\/supabase start[ \t]*\r?$/gm);
  const mitWiederholung = workflow.match(/^[ \t]*for i in 1 2 3; do \.\/node_modules\/\.bin\/supabase start && break;/gm);

  expect(ohneWiederholung ?? [], "Supabase-Starts ohne Wiederholung").toHaveLength(0);
  expect(mitWiederholung ?? [], "Supabase-Starts mit Wiederholung").toHaveLength(2);
}

it("weist einen Supabase-Start ohne Wiederholung zurück", () => {
  expect(() => pruefeSupabaseStarts("run: |\n  ./node_modules/.bin/supabase start\n"))
    .toThrow("Supabase-Starts ohne Wiederholung");
});

it("wiederholt den Supabase-Start in beiden Replay-Jobs", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/agentur-gate.yml", import.meta.url), "utf8");

  pruefeSupabaseStarts(workflow);
});
