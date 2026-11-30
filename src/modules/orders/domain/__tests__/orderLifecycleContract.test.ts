import { describe, expect, it } from "vitest";
import {
  assertOrderTransition,
  istErlaubterUebergang,
  ORDER_LIFECYCLE_STATUS_SEQUENCE,
} from "../orderLifecycleContract";

const expected = {
  angenommen: ["galvanik"],
  galvanik: ["angenommen", "fertig"],
  fertig: ["galvanik", "abgeholt"],
  abgeholt: [],
} satisfies Record<(typeof ORDER_LIFECYCLE_STATUS_SEQUENCE)[number], string[]>;

describe("Auftragszustände", () => {
  it.each(ORDER_LIFECYCLE_STATUS_SEQUENCE)("belegt alle Ziele aus %s", (from) => {
    const allowed: string[] = expected[from];
    for (const to of ORDER_LIFECYCLE_STATUS_SEQUENCE) {
      expect(istErlaubterUebergang(from, to)).toBe(allowed.includes(to));
      const transition = () => assertOrderTransition(from, to);
      if (allowed.includes(to)) expect(transition).not.toThrow();
      else expect(transition).toThrow("ORDER_TRANSITION_NOT_ALLOWED");
    }
  });

  it("weist unbekannte Ausgangs- und Zielzustände ab", () => {
    expect(() => assertOrderTransition("abgeschlossen", "galvanik"))
      .toThrow("ORDER_TRANSITION_NOT_ALLOWED");
    expect(() => assertOrderTransition("galvanik", "abgeschlossen"))
      .toThrow("ORDER_TRANSITION_NOT_ALLOWED");
  });
});
