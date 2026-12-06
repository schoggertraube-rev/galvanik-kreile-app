import { findOrderPartPhoto } from "@/lib/domain/evidenceVisibility";
import {readWorkshopQuoteGoodsAction} from '@/app/actions/quotes.actions';
import { hasAuthorizationArea, resolveAuthorization } from "@/lib/server/authorization";
import {
  buildWerkstattData,
  type WorkshopViewModel,
  type WerkstattSurfaceOrder,
} from "@/modules/werkstatt/public";
import {
  getGalvanikOrdersAction,
  getWarendurchlaufKPIs,
  getWareneingangOrdersAction,
  type WarendurchlaufOrder,
} from "@/app/warendurchlauf/actions";
import { WerkstattAppAdapter } from "./WerkstattAppAdapter";

const DENIAL_MESSAGE = "Zugriff nicht erlaubt.";
const ERROR_MESSAGE = "Werkstattdaten konnten nicht sicher geladen werden.";
const CONFLICT_MESSAGE = "Werkstattdaten enthalten widersprüchliche Auftragskennungen.";

function render(view: WorkshopViewModel) {
  return <WerkstattAppAdapter view={view} />;
}

function hasDuplicateCanonicalOrder(orders: readonly WarendurchlaufOrder[]) {
  const ids = new Set<string>();
  const orderNumbers = new Set<string>();

  for (const order of orders) {
    if (ids.has(order.id) || orderNumbers.has(order.orderNumber)) return true;
    ids.add(order.id);
    orderNumbers.add(order.orderNumber);
  }

  return false;
}

export default async function WarendurchlaufIndex() {
  let authorization;
  try {
    authorization = await resolveAuthorization();
  } catch {
    return render({ kind: "error", message: ERROR_MESSAGE });
  }

  if (!authorization.ok) {
    return render({
      kind: authorization.reason === "AUTHORIZATION_UNAVAILABLE" ? "error" : "denied",
      message: authorization.reason === "AUTHORIZATION_UNAVAILABLE" ? ERROR_MESSAGE : DENIAL_MESSAGE,
    });
  }

  if (!authorization.data.permissions.includes("perm_view_leitstand")) {
    return render({ kind: "denied", message: DENIAL_MESSAGE });
  }

  let wareneingangResult;
  let galvanikResult;
  let kpiResult;
  let quoteGoodsResult;
  try {
    [wareneingangResult, galvanikResult, kpiResult,quoteGoodsResult] = await Promise.all([
      getWareneingangOrdersAction(),
      getGalvanikOrdersAction(true),
      getWarendurchlaufKPIs(),
      readWorkshopQuoteGoodsAction(),
    ]);
  } catch {
    return render({ kind: "error", message: ERROR_MESSAGE });
  }

  if (!wareneingangResult.ok || !galvanikResult.ok || !kpiResult.ok) {
    const denied =
      (!wareneingangResult.ok && ["AUTH_ERROR", "FORBIDDEN"].includes(wareneingangResult.error)) ||
      (!galvanikResult.ok && ["AUTH_ERROR", "FORBIDDEN"].includes(galvanikResult.error)) ||
      (!kpiResult.ok && ["AUTH_ERROR", "FORBIDDEN"].includes(kpiResult.error));

    return render({
      kind: denied ? "denied" : "error",
      message: denied ? DENIAL_MESSAGE : ERROR_MESSAGE,
    });
  }

  const canCreateOrder = hasAuthorizationArea(authorization.data, "eingang");

  if (hasDuplicateCanonicalOrder([...wareneingangResult.data, ...galvanikResult.data])) {
    return render({ kind: "conflict", message: CONFLICT_MESSAGE });
  }

  if (wareneingangResult.data.length === 0 && galvanikResult.data.length === 0
    && quoteGoodsResult.code === "OK" && quoteGoodsResult.quotes.length === 0 && !quoteGoodsResult.limited) {
    return render({ kind: "empty", canCreateOrder });
  }

  const auftraege = [...wareneingangResult.data, ...galvanikResult.data];
  const offeneKundenantworten = new Set(galvanikResult.werkstatt?.freigabebedarf?.auftragIds);
  const fotos = new Map<string, NonNullable<WerkstattSurfaceOrder["foto"]>>();
  if (authorization.data.permissions.includes("perm_op_photos")) {
    const { readOrderEvidenceBatch } = await import("@/lib/server/evidenceRead");
    const mitTeilen = auftraege.filter(order => order.parts?.length);
    const belege = await readOrderEvidenceBatch(authorization.data, mitTeilen.map(order => order.id));
    for (const order of mitTeilen) {
      const beleg = belege.get(order.id);
      if (beleg?.code !== "OK") continue;
      const foto = findOrderPartPhoto(authorization.data, order.id, order.parts.slice(0, 1), beleg.data, beleg.intakePhotoFiles);
      if (foto) fotos.set(order.id, foto);
    }
  }
  function toWerkstattSurfaceOrder(order: WarendurchlaufOrder): WerkstattSurfaceOrder {
    const erstesTeil = order.parts?.[0];
    return {
      foto: fotos.get(order.id),
      plattenPositionen: order.parts?.map(p => ({id:p.id,name:p.name,quantity:p.quantity})),
      erstesTeil: erstesTeil ? { id: erstesTeil.id, name: erstesTeil.name, quantity: erstesTeil.quantity } : undefined,
      offenePositionen: order.parts?.filter(part => part.currentStationId !== "fertig").length,
      naechsterSchritt: order.task?.trim() || undefined,
      kundenantwortOffen: offeneKundenantworten.has(order.id) || undefined,
      ausgabeFrei:order.ausgabeFrei,
      id: order.id,
      orderNumber: order.orderNumber,
      customerName: order.customerName,
      title: order.title,
      itemDescription: order.itemDescription,
      surfaceRequested: order.surfaceRequested,
      station: order.station,
      status: order.status,
      statusText: order.statusText,
      risk: order.risk,
      dueDate: order.dueDate,
      dueLabel: order.dueLabel,
      dueValue: order.dueValue,
      kurzfrist: order.kurzfrist,
    };
  }
  return render({
    kind: "data",
    quoteGoods:quoteGoodsResult.code==="OK"?quoteGoodsResult.quotes:[],quoteGoodsLimited:quoteGoodsResult.code==="OK"&&quoteGoodsResult.limited,quoteGoodsError:quoteGoodsResult.code==="OK"?null:quoteGoodsResult.message,
    ...buildWerkstattData({
      wareneingang: wareneingangResult.data.map(toWerkstattSurfaceOrder),
      galvanik: galvanikResult.data.map(toWerkstattSurfaceOrder),
      canCreateOrder,
      greetingName: authorization.data.displayName ?? null,
      kpis: kpiResult.data,
      loadedAt: new Date().toISOString(),
    }),
  });
}
