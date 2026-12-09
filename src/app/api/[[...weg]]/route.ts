import { GET as dateiaenderungen } from "../device-file-changes/handler";
import { GET as angebotPdf } from "../documents/[documentId]/quote-pdf/handler";
import { GET as tagmodell } from "../heute/modell/handler";
import { GET as tagNeuaufbau } from "../heute/neuaufbau/handler";
import { GET as eingangsentwuerfe } from "../intake-drafts/handler";
import { GET as rechnungPdf } from "../invoices/[invoiceId]/pdf/handler";
import { GET as auftraege } from "../lesen/auftraege/handler";
import { GET as kunden } from "../lesen/kunden/handler";
import { GET as erreichbarkeit } from "../offline/heartbeat/handler";
import { POST as offlineReplay } from "../offline/replay/handler";
import { GET as takt } from "../takt/handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Endpunkt = { methode: "GET" | "POST"; handler: (request: Request) => Promise<Response> };
type Kontext = { params: Promise<{ weg?: string[] }> };

const endpunkte = new Map<string, Endpunkt>([
  ["device-file-changes", { methode: "GET", handler: dateiaenderungen }],
  ["heute/modell", { methode: "GET", handler: tagmodell }],
  ["heute/neuaufbau", { methode: "GET", handler: tagNeuaufbau }],
  ["intake-drafts", { methode: "GET", handler: eingangsentwuerfe }],
  ["lesen/auftraege", { methode: "GET", handler: auftraege }],
  ["lesen/kunden", { methode: "GET", handler: kunden }],
  ["offline/heartbeat", { methode: "GET", handler: erreichbarkeit }],
  ["offline/replay", { methode: "POST", handler: offlineReplay }],
  ["takt", { methode: "GET", handler: takt }],
]);

function waehleEndpunkt(weg: string[]): Endpunkt | undefined {
  const [bereich, id, aktion] = weg;
  if (weg.length === 3 && bereich === "documents" && aktion === "quote-pdf") {
    return { methode: "GET", handler: request => angebotPdf(request, { params: Promise.resolve({ documentId: id }) }) };
  }
  if (weg.length === 3 && bereich === "invoices" && aktion === "pdf") {
    return { methode: "GET", handler: request => rechnungPdf(request, { params: Promise.resolve({ invoiceId: id }) }) };
  }
  // Ein dekodierter Schrägstrich in einem Segment darf keinen statischen Pfad treffen.
  if (weg.some(segment => segment.includes("/"))) return undefined;
  return endpunkte.get(weg.join("/"));
}

async function verteile(request: Request, { params }: Kontext): Promise<Response> {
  const { weg = [] } = await params;
  const endpunkt = waehleEndpunkt(weg);
  if (!endpunkt) return new Response(null, { status: 404 });

  const { methode, handler } = endpunkt;
  if (request.method === "OPTIONS") {
    const allow = methode === "GET" ? "GET, HEAD, OPTIONS" : "OPTIONS, POST";
    return new Response(null, { status: 204, headers: { Allow: allow } });
  }
  if (request.method === methode || methode === "GET" && request.method === "HEAD") {
    return handler(request);
  }
  return new Response(null, { status: 405 });
}

export { verteile as GET, verteile as POST, verteile as PUT, verteile as PATCH,
  verteile as DELETE, verteile as HEAD, verteile as OPTIONS };
