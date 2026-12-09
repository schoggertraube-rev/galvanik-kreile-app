import { describe, expect, it, vi } from "vitest";
import { GET, HEAD, OPTIONS, POST } from "./route";

vi.mock("@/app/actions/eingang.actions", () => ({
  getIntakeFileChangesAction: async () => ({ code: "OK", changes: [] }),
  getIntakeDraftsAction: async () => ({ code: "FORBIDDEN" }),
}));
vi.mock("@/app/actions/offlineWorkshop.actions", () => ({}));
vi.mock("@/app/actions/quotes.actions", () => ({
  readQuotePdfAction: async ({ quoteId }: { quoteId: string }) => ({
    code: "OK", pdf: new Uint8Array([37, 80, 68, 70]), quoteNumber: quoteId,
  }),
}));
vi.mock("@/lib/server/authorization", () => ({
  resolveAuthorization: async () => ({ ok: true, data: {} }),
}));
vi.mock("@/lib/server/invoiceRead", () => ({
  readInvoicePdf: async (_auth: unknown, invoiceId: string) => ({
    code: "OK", data: { pdf: new Uint8Array([37, 80, 68, 70]), invoiceNumber: invoiceId },
  }),
}));
vi.mock("@/lib/server/ordersListRead", () => ({
  getOrdersBaseDb: async () => ({ ok: true, data: [] }),
}));
vi.mock("@/lib/server/customersListRead", () => ({
  getCustomersDb: async () => ({ ok: false, error: "FORBIDDEN" }),
}));
vi.mock("../takt/handler", () => ({
  GET: async (request: Request) => new Response(null, {
    status: request.headers.get("Authorization") === "Bearer TEST" ? 200 : 401,
  }),
}));
vi.mock("../heute/modell/handler", () => ({
  GET: async () => new Response(null, { status: 400 }),
}));
vi.mock("../heute/neuaufbau/handler", () => ({
  GET: async () => new Response(null, { status: 403 }),
}));
vi.mock("@/db/readBudget", () => ({
  withPageReadHardDeadline: async () => {},
}));

const id = "40000000-1234-4567-8123-400000000001";
const methoden = { GET, POST, HEAD, OPTIONS };

function abruf(methode: keyof typeof methoden, pfad: string) {
  const url = new URL("/api/" + pfad, "http://localhost");
  return methoden[methode](new Request(url, { method: methode, headers: { Authorization: "Bearer TEST" } }), {
    params: Promise.resolve({ weg: url.pathname.slice(5).split("/").map(decodeURIComponent).filter(Boolean) }),
  });
}

describe("API-Sammelroute", () => {
  it.each([
    ["GET", "device-file-changes", 200],
    ["GET", "documents/" + id + "/quote-pdf", 200],
    ["GET", "heute/modell", 400],
    ["GET", "heute/neuaufbau", 403],
    ["GET", "intake-drafts", 403],
    ["GET", "invoices/" + id + "/pdf?kind=cancellation", 200],
    ["GET", "lesen/auftraege?stufe=basis", 200],
    ["GET", "lesen/kunden", 403],
    ["GET", "offline/heartbeat", 204],
    ["POST", "offline/replay", 403],
    ["GET", "takt", 200],
  ] as const)("%s /api/%s liefert %s über den vorhandenen Handler", async (methode, pfad, status) => {
    const response = await abruf(methode, pfad);
    expect(response.status).toBe(status);
    if (pfad.includes(id)) {
      expect(response.headers.get("content-disposition")).toContain(id);
      expect(await response.text()).toBe("%PDF");
    }
  });

  it("behält 404, 405 und die erlaubten Methoden je Pfad bei", async () => {
    expect((await abruf("GET", "unbekannt")).status).toBe(404);
    expect((await abruf("GET", "lesen%2Fkunden")).status).toBe(404);
    expect((await abruf("OPTIONS", "")).status).toBe(404);
    expect((await abruf("POST", "intake-drafts")).status).toBe(405);
    expect((await abruf("HEAD", "offline/replay")).status).toBe(405);
    expect((await abruf("HEAD", "takt")).status).toBe(200);
    expect((await abruf("OPTIONS", "offline/replay")).headers.get("Allow")).toBe("OPTIONS, POST");
    expect((await abruf("OPTIONS", "takt")).headers.get("Allow")).toBe("GET, HEAD, OPTIONS");
  });
});
