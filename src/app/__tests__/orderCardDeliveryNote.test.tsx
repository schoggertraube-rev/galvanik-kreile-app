// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { OrderCardActionPorts, OrderCardState } from "@/modules/orders/public";
import { OrderCardAppAdapter } from "../orders/OrderCardAppAdapter";

const ports = vi.hoisted(() => ({ load: vi.fn(), deliveryNote: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/lib/auth/PermissionsContext", () => ({
  usePermissions: () => ({ canAction: () => true, hasArea: (area: string) => area === "auftraege", hasPermission: () => true }),
}));
vi.mock("@/app/actions/catalog.actions", () => ({ getActiveCatalogAction: async () => ({ code: "OK", services: [] }) }));
vi.mock("@/app/actions/orders.actions", () => ({
  getLiveOrderCardAction: ports.load, getExtraWorkMasterDataAction: async () => ({ code: "FORBIDDEN" }),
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
  </>,
}));

const orderId = "TEST-LIEFERSCHEIN";
function openCard() {
  ports.load.mockResolvedValue({ code: "OK", data: {
    card: { id: orderId, orderNumber: "TEST-1", version: 1, station: "wareneingang", dueAt: "2026-12-01", items: [] },
    evidence: [],
  }});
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
