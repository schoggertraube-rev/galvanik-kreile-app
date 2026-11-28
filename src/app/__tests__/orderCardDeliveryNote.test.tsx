// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OrderCardActionPorts, OrderCardState } from "@/modules/orders/public";
import { OrderCardAppAdapter } from "../orders/OrderCardAppAdapter";

const ports = vi.hoisted(() => ({ load: vi.fn(), deliveryNote: vi.fn(), dueDate: vi.fn(), content: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/lib/auth/PermissionsContext", () => ({
  usePermissions: () => ({ canAction: () => true, hasArea: (area: string) => area === "auftraege", hasPermission: () => true }),
}));
vi.mock("@/app/actions/catalog.actions", () => ({ getActiveCatalogAction: async () => ({ code: "OK", services: [] }) }));
vi.mock("@/app/actions/orders.actions", () => ({
  getLiveOrderCardAction: ports.load, getExtraWorkMasterDataAction: async () => ({ code: "FORBIDDEN" }),
  changeOrderPromisedDueDateAction: ports.dueDate,
  changeOrderContentAction: ports.content,
}));
vi.mock("@/app/actions/payments.actions", () => ({ getOrderPaymentStateAction: async () => ({ code: "FORBIDDEN" }) }));
vi.mock("@/app/actions/eingang.actions", () => ({}));
vi.mock("@/app/actions/invoices.actions", () => ({}));
vi.mock("@/app/actions/goodsOut.actions", () => ({}));
vi.mock("@/app/actions/pdf.actions", () => ({ generateDeliveryNote: ports.deliveryNote }));
vi.mock("@/app/actions/customers.actions", () => ({}));
vi.mock("@/app/actions/complaints.actions", () => ({ getComplaints: vi.fn() }));
vi.mock("@/app/warendurchlauf/actions", () => ({}));
vi.mock("@/modules/logging/public", () => ({ reportProtocolClientError: vi.fn() }));
vi.mock("@/app/warendurchlauf/galvanik/GalvanikHandoffAttachmentAppAdapter", () => ({ useGalvanikHandoffAttachmentPorts: () => ({}) }));
vi.mock("@/components/attachments/DomainAttachmentPanel", () => ({ DomainAttachmentPanel: () => null }));
vi.mock("@/components/layout/GlobalCreateFlow", () => ({ requestGlobalCreate: vi.fn() }));
vi.mock("@/lib/offline/pendingStore", () => ({ capturePendingItemFinished: vi.fn() }));
vi.mock("@/lib/offline/devicePortRead", () => ({}));
vi.mock("@/lib/offline/workshopRejectionContract", () => ({}));
vi.mock("@/components/communication/CommunicationPanel", () => ({ CommunicationPanel: () => null }));
vi.mock("@/modules/orders/public", () => ({
  ComplaintPanel: () => null,
  OrderCardView: ({ state, actions }: { state: OrderCardState; actions: OrderCardActionPorts }) => state.kind === "data" && <>
    <p>{actions.feedback.message}</p>
    <button onClick={() => void actions.onPrintDeliveryNote?.()}>Lieferschein drucken</button>
    <button disabled={actions.feedback.kind === "submitting"} onClick={() => void actions.onChangeDueDate?.("2026-12-03", "TEST")}>Termin speichern</button>
    <button disabled={actions.feedback.kind === "submitting"} onClick={() => void actions.onSaveContent?.({ note: "TEST", items: [] })}>Auftragsnotiz speichern</button>
  </>,
}));

const orderId = "TEST-LIEFERSCHEIN";
function openCard(followingVersion = 1) {
  const response = (version: number) => ({ code: "OK", data: {
    card: { id: orderId, orderNumber: "TEST-1", version, station: "wareneingang", dueAt: "2026-12-01", items: [] },
    evidence: [],
  }});
  ports.load.mockResolvedValueOnce(response(1)).mockResolvedValue(response(followingVersion));
  return render(<OrderCardAppAdapter orderId={orderId} />);
}
afterEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
it.each([
  "Firmendaten fehlen. Trag sie in den Einstellungen ein.",
  "PLZ fehlt beim Kunden. Trag es in den Kundendaten ein.",
])("zeigt den Hinweis zum fehlenden Nachweis: %s", async (message) => {
  const popup = { close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  ports.deliveryNote.mockResolvedValue({ code: "VALIDATION_ERROR", message });

  openCard();
  fireEvent.click(await screen.findByRole("button", { name: "Lieferschein drucken" }));

  expect(await screen.findByText(message)).toBeVisible();
  expect(popup.close).toHaveBeenCalledOnce();
  expect(ports.deliveryNote).toHaveBeenCalledWith(orderId, { withResult: true });
});

it("lässt die Karte bei bekanntem Netzausfall bedienbar", async () => {
  openCard();
  const button = await screen.findByRole("button", { name: "Termin speichern" });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fireEvent.click(button);
  expect(await screen.findByText("Geht nur mit Netz")).toBeVisible();
  expect(button).toBeEnabled();
  expect(ports.dueDate).not.toHaveBeenCalled();
});

it.each([
  { action: "due-date", port: ports.dueDate, buttonName: "Termin speichern" },
  { action: "content", port: ports.content, buttonName: "Auftragsnotiz speichern" },
])("lädt nach einer verlorenen Antwort für $action nach und behält Kennung und Version", async ({ action, port, buttonName }) => {
  port.mockRejectedValueOnce(new Error("TEST Netzabbruch"))
    .mockResolvedValueOnce({ code: "CONFLICT", message: "TEST Stand geändert" });
  openCard(2);
  const button = await screen.findByRole("button", { name: buttonName });
  fireEvent.click(button);
  expect(await screen.findByText("Ergebnis unklar")).toBeVisible();
  expect(button).toBeEnabled();
  const { clientEventId } = port.mock.calls[0][0];
  const storageKey = `karte:${action}:${orderId}`;
  expect(JSON.parse(sessionStorage.getItem(storageKey) ?? "null")).toEqual({ clientEventId, expectedVersion: 1 });
  await waitFor(() => expect(ports.load.mock.calls.length).toBeGreaterThan(1));
  fireEvent.click(button);
  await waitFor(() => expect(port).toHaveBeenCalledTimes(2));
  expect(port.mock.calls[1][0]).toMatchObject({ clientEventId, expectedVersion: 1 });
  expect(await screen.findByText("TEST Stand geändert Der Auftrag wurde neu geladen.")).toBeVisible();
  expect(sessionStorage.getItem(storageKey)).toBeNull();
});
