// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { OrderCardActionPorts, OrderCardState } from "@/modules/orders/public";
import { OrderCardAppAdapter } from "../orders/OrderCardAppAdapter";

const ports = vi.hoisted(() => ({
  load: vi.fn(),
  deliveryNote: vi.fn(),
  dueDate: vi.fn(),
  content: vi.fn(),
  confirmPayment: vi.fn(),
  finishItem: vi.fn(),
  duplicate: vi.fn(),
  saveTracking: vi.fn(),
  readShipping: vi.fn(),
  recordGoodsOut: vi.fn(),
  shippingState: { storedTrackingNumber: null as string | null, expectedUpdatedAt: null as string | null, orderVersion: 1 },
  shippingPartition: null as string | null,
  pendingItem: vi.fn(),
  deviceRead: vi.fn(),
  offlineEnabled: false,
  readPayment: vi.fn().mockResolvedValue({ code: "FORBIDDEN" }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/lib/auth/PermissionsContext", () => ({
  usePermissions: () => ({
    canAction: () => true, hasArea: (area: string) => area === "auftraege", hasPermission: () => true,
    status: "authenticated", offlineScope: ports.offlineEnabled ? "TEST-WERKSTATT" : ports.shippingPartition, offline24h: ports.offlineEnabled,
  }),
}));
vi.mock("@/app/actions/catalog.actions", () => ({ getActiveCatalogAction: async () => ({ code: "OK", services: [] }) }));
vi.mock("@/app/actions/orders.actions", () => ({
  getLiveOrderCardAction: ports.load, getExtraWorkMasterDataAction: async () => ({ code: "FORBIDDEN" }),
  getOrderWorkshopToolsAction: async () => ({ code: "FORBIDDEN" }),
  changeOrderPromisedDueDateAction: ports.dueDate,
  changeOrderContentAction: ports.content,
  setOrderItemFinishedAction: ports.finishItem,
  saveManualTrackingAction: ports.saveTracking,
  getManualShippingAction: ports.readShipping,
}));
vi.mock("@/app/actions/payments.actions", () => ({
  getOrderPaymentStateAction: ports.readPayment,
  confirmPaymentAction: ports.confirmPayment,
}));
vi.mock("@/app/actions/eingang.actions", () => ({ createOrderIntakeAction: ports.duplicate }));
vi.mock("@/app/actions/logging.actions", () => ({ leseVorgangsakteAction: vi.fn() }));
vi.mock("@/app/actions/invoices.actions", () => ({}));
vi.mock("@/app/actions/goodsOut.actions", () => ({ recordGoodsOutAction: ports.recordGoodsOut }));
vi.mock("@/app/actions/pdf.actions", () => ({ generateDeliveryNote: ports.deliveryNote }));
vi.mock("@/app/actions/customers.actions", () => ({}));
vi.mock("@/app/actions/complaints.actions", () => ({ getComplaints: vi.fn() }));
vi.mock("@/app/warendurchlauf/actions", () => ({}));
vi.mock("@/modules/logging/public", () => ({ reportProtocolClientError: vi.fn() }));
vi.mock("@/app/warendurchlauf/galvanik/GalvanikHandoffAttachmentAppAdapter", () => ({ useGalvanikHandoffAttachmentPorts: () => ({}) }));
vi.mock("@/components/attachments/DomainAttachmentPanel", () => ({ DomainAttachmentPanel: () => null }));
vi.mock("@/components/layout/GlobalCreateFlow", () => ({ requestGlobalCreate: vi.fn() }));
vi.mock("@/lib/offline/pendingStore", () => ({ capturePendingItemFinished: ports.pendingItem }));
vi.mock("@/lib/offline/devicePortRead", () => ({
  captureDeviceReadFence: vi.fn().mockResolvedValue(null),
  readDevicePortResponse: ports.deviceRead,
  retainDevicePortResponse: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/offline/workshopRejectionContract", () => ({}));
vi.mock("@/components/communication/CommunicationPanel", () => ({ CommunicationPanel: () => null }));
vi.mock("@/modules/orders/public", () => ({
  ComplaintPanel: () => null,
  OrderStationAttachmentPanel: () => null,
  OrderCardView: ({ state, actions, deviceInvoiceId }: { state: OrderCardState; actions: OrderCardActionPorts; deviceInvoiceId?: string }) => state.kind === "data" && <>
    <p>{actions.feedback.message}</p>
    <p>{state.card.title}</p>
    {deviceInvoiceId && <p>{deviceInvoiceId}</p>}
    <button onClick={() => void actions.onPrintDeliveryNote?.()}>Lieferschein drucken</button>
    <button disabled={actions.feedback.kind === "submitting"} onClick={() => void actions.onChangeDueDate?.("2026-12-03", "TEST")}>Termin speichern</button>
    <button disabled={actions.feedback.kind === "submitting"} onClick={() => void actions.onSaveContent?.({ note: "TEST", items: [] })}>Auftragsnotiz speichern</button>
    <button disabled={actions.feedback.kind === "submitting"} onClick={() => void actions.onConfirmPayment("bar")}>Zahlung bestätigen</button>
    {actions.itemStatus?.visible && <button onClick={() => void actions.onToggleItemFinished?.("TEST-TEIL", true)}>Teil fertig melden</button>}
    <button disabled={actions.feedback.kind === "submitting"} onClick={() => void actions.onDuplicate?.()}>Duplizieren</button>
    <button onClick={() => void actions.manualShipping?.send({
      shipmentId: "TEST-PAKET", expectedUpdatedAt: ports.shippingState.expectedUpdatedAt, groupId: "TEST-GRUPPE",
      groupOrderVersions: { [orderId]: ports.shippingState.orderVersion }, trackingNumber: "TEST-NUMMER",
      storedTrackingNumber: ports.shippingState.storedTrackingNumber, reason: null, allowFormatMismatch: false,
    })}>Versenden</button>
    {state.card.payment.kind === "available" && <p>{state.card.payment.value.openAmountCents} Cent offen</p>}
  </>,
}));

const orderId = "TEST-LIEFERSCHEIN";
const shippingPartition = "a".repeat(64);
const firstShippingLogin = "b".repeat(64);
function openShippingLogin(loginScope = firstShippingLogin) {
  ports.shippingPartition = shippingPartition;
  Object.assign(document.documentElement.dataset, {
    authStatus: "authenticated", offlineScope: shippingPartition, offlineLoginScope: loginScope,
  });
}

function openCard(followingVersion = 1, station = "wareneingang") {
  const response = (version: number) => ({ code: "OK", data: {
    card: { id: orderId, orderNumber: "TEST-1", version, station, dueAt: "2026-12-01", items: [] },
    evidence: [],
  }});
  ports.load.mockResolvedValueOnce(response(1)).mockResolvedValue(response(followingVersion));
  return render(<OrderCardAppAdapter orderId={orderId} />);
}
afterEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  ports.offlineEnabled = false;
  ports.shippingPartition = null;
  ports.shippingState = { storedTrackingNumber: null, expectedUpdatedAt: null, orderVersion: 1 };
  const state = document.documentElement.dataset;
  delete state.authStatus;
  delete state.offlineScope;
  delete state.offlineLoginScope;
});

it("keeps the device order open after repeated failed reads and replaces it with the first fresh response", async () => {
  ports.offlineEnabled = true;
  document.cookie = `kreile_offline_cache_scope=${firstShippingLogin}; Path=/`;
  const card = {
    id: orderId, orderNumber: "TEST-1", title: "TEST Gerätestand", version: 1,
    station: "angenommen", items: [],
  };
  let finishRead!: (result: unknown) => void;
  ports.load.mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }))
    .mockResolvedValueOnce({ code: "UNAVAILABLE", message: "TEST Nicht erreichbar" })
    .mockResolvedValueOnce({ code: "OK", data: { card: { ...card, title: "TEST Serverstand" }, evidence: [] } });
  ports.readPayment.mockResolvedValueOnce({
    code: "OK", data: { orderId, invoiceState: "issued", payment: { invoiceId: "TEST-PDF" } },
  });
  ports.deviceRead.mockResolvedValueOnce({
    code: "OK", value: {
      port: "order.u2", sourceLoginScope: firstShippingLogin,
      serverReadAt: "2026-11-30T16:00:00Z", data: { card }, response: {},
    },
  });
  try {
    render(<OrderCardAppAdapter orderId={orderId} />);
    expect(await screen.findByText("TEST Gerätestand")).toBeInTheDocument();
    expect(await screen.findByText("TEST-PDF")).toBeInTheDocument();
    vi.useFakeTimers();
    await act(async () => {
      finishRead({ code: "UNAVAILABLE", message: "TEST Nicht erreichbar" });
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText("TEST Gerätestand")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByText("TEST Serverstand")).toBeInTheDocument();
    expect(screen.queryByText("TEST Gerätestand")).not.toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(ports.load).toHaveBeenCalledTimes(3);
  } finally {
    document.cookie = "kreile_offline_cache_scope=; Path=/; Max-Age=0";
  }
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

it("dupliziert nach einer verlorenen Antwort mit derselben Kennung", async () => {
  ports.duplicate.mockRejectedValueOnce(new TypeError("TEST Netzabbruch")).mockResolvedValueOnce({
    code: "OK", replayed: true, receipt: {
      actorId: "TEST-NUTZER", recordedAt: "2026-11-29T07:00:00.000Z", eventId: "TEST-EREIGNIS",
      receiptId: "TEST-QUITTUNG", orderNumber: "TEST-KOPIE",
    },
  });
  openCard();
  const button = await screen.findByRole("button", { name: "Duplizieren" });
  fireEvent.click(button);
  expect(await screen.findByText("Ergebnis unklar")).toBeVisible();
  expect(button).toBeEnabled();
  const first = ports.duplicate.mock.calls[0][0];
  expect(sessionStorage.getItem(`karte:duplicate:${orderId}`)).toContain(first.clientEventId);
  fireEvent.click(button);
  expect(await screen.findByText("Auftrag wurde als TEST-KOPIE dupliziert.")).toBeVisible();
  expect(ports.duplicate.mock.calls[1][0]).toEqual(first);
});

it("verwendet nach Netzabbruch dieselben Kennungen für Sendungsnummer und Versand", async () => {
  openShippingLogin();
  vi.stubGlobal("crypto", webcrypto);
  ports.saveTracking.mockRejectedValueOnce(new TypeError("TEST Netzabbruch")).mockResolvedValueOnce({ code: "OK" });
  ports.readShipping.mockResolvedValue({ code: "OK", data: {
    shipments: [], shipmentGroups: [{ id: "TEST-GRUPPE", version: "TEST-FASSUNG", members: [
      { orderId, orderVersion: 1, shipmentId: "TEST-PAKET", trackingNumber: "TEST-NUMMER", sendungId: "TEST-GRUPPE" },
    ] }],
  } });
  ports.recordGoodsOut.mockRejectedValueOnce(new TypeError("TEST Netzabbruch")).mockResolvedValueOnce({
    code: "OK", receipt: { shipments: [{ orderId, goodsOutEventId: "TEST-EREIGNIS" }] },
  });
  const card = openCard();
  fireEvent.click(await screen.findByRole("button", { name: "Versenden" }));
  expect(await screen.findByText("Ergebnis unklar")).toBeVisible();
  const tracking = ports.saveTracking.mock.calls[0][0];
  ports.shippingState.storedTrackingNumber = "TEST-NUMMER";
  ports.shippingState.expectedUpdatedAt = "2026-11-29T08:00:00.000Z";
  card.unmount();
  const reopened = openCard();
  fireEvent.click(await screen.findByRole("button", { name: "Versenden" }));
  expect(await screen.findByText("Ergebnis unklar")).toBeVisible();
  expect(ports.saveTracking.mock.calls[1][0]).toEqual(tracking);
  const handover = ports.recordGoodsOut.mock.calls[0][0];
  ports.shippingState.orderVersion = 2;
  reopened.unmount();
  openCard(2);
  fireEvent.click(await screen.findByRole("button", { name: "Versenden" }));
  await waitFor(() => expect(ports.recordGoodsOut).toHaveBeenCalledTimes(2));
  expect(ports.recordGoodsOut.mock.calls[1][0]).toEqual(handover);
  expect(ports.saveTracking).toHaveBeenCalledTimes(2);
});

it("verwendet nach einer neuen Anmeldung keinen Versandvorgang der vorherigen Anmeldung", async () => {
  openShippingLogin();
  ports.saveTracking.mockRejectedValue(new TypeError("TEST Netzabbruch"));
  const previous = openCard();
  fireEvent.click(await screen.findByRole("button", { name: "Versenden" }));
  expect(await screen.findByText("Ergebnis unklar")).toBeVisible();
  const firstId = ports.saveTracking.mock.calls[0][0].clientEventId;
  expect(sessionStorage.getItem(`karte:versand-vorgang:${shippingPartition}:${firstShippingLogin}:${orderId}`)).toContain(firstId);
  previous.unmount();

  openShippingLogin("c".repeat(64));
  openCard();
  fireEvent.click(await screen.findByRole("button", { name: "Versenden" }));
  expect(await screen.findByText("Ergebnis unklar")).toBeVisible();
  expect(ports.saveTracking.mock.calls[1][0].clientEventId).not.toBe(firstId);
  expect(ports.recordGoodsOut).not.toHaveBeenCalled();
});

it("setzt einen verspäteten Versand nach einem Anmeldewechsel nicht fort", async () => {
  openShippingLogin();
  const tracking = Promise.withResolvers<unknown>();
  ports.saveTracking.mockImplementationOnce(() => tracking.promise);
  openCard();
  fireEvent.click(await screen.findByRole("button", { name: "Versenden" }));
  await waitFor(() => expect(ports.saveTracking).toHaveBeenCalledOnce());

  openShippingLogin("c".repeat(64));
  await act(async () => tracking.resolve({ code: "OK" }));
  expect(ports.readShipping).not.toHaveBeenCalled();
  expect(ports.recordGoodsOut).not.toHaveBeenCalled();
  expect(sessionStorage.getItem(`karte:versand-vorgang:${shippingPartition}:${firstShippingLogin}:${orderId}`)).toBeNull();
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

it.each([false, true])("liest nach verspäteter Zahlungsantwort erneut (erste Abfrage läuft: %s)", async (firstReadPending) => {
  const payment = (openAmountCents: number) => ({ code: "OK", data: {
    orderId, orderNumber: "TEST-1", orderVersion: 1, physicalStatus: "wareneingang",
    mode: "rechnung", invoiceState: "issued",
    payment: { invoiceId: "TEST-RECHNUNG", paymentVersion: 1, openAmountCents },
  } });
  const lateResponse = Promise.withResolvers<{ code: string }>();
  const firstRead = Promise.withResolvers<ReturnType<typeof payment>>();
  ports.readPayment.mockResolvedValueOnce(payment(10000)).mockImplementationOnce(() => firstRead.promise)
    .mockResolvedValueOnce(payment(0));
  ports.confirmPayment.mockReturnValueOnce(lateResponse.promise);

  openCard();
  await screen.findByText("10000 Cent offen");
  vi.useFakeTimers();
  const button = screen.getByRole("button", { name: "Zahlung bestätigen" });
  fireEvent.click(button);
  await act(() => vi.advanceTimersByTimeAsync(10000));

  expect(screen.getByText("Ergebnis unklar")).toBeVisible();
  expect(button).toBeEnabled();
  expect(ports.readPayment).toHaveBeenCalledTimes(2);
  if (!firstReadPending) await act(async () => firstRead.resolve(payment(10000)));
  await act(async () => lateResponse.resolve({ code: "OK" }));
  if (firstReadPending) {
    expect(ports.readPayment).toHaveBeenCalledTimes(2);
    await act(async () => firstRead.resolve(payment(10000)));
  }

  expect(screen.getByText("0 Cent offen")).toBeVisible();
  expect(ports.confirmPayment).toHaveBeenCalledOnce();
  expect(ports.readPayment).toHaveBeenCalledTimes(3);
});


it("verwendet nach einer verspäteten Terminquittung die neu gelesene Fassung", async () => {
  const late = Promise.withResolvers<{ code: string }>();
  ports.dueDate.mockReturnValueOnce(late.promise).mockResolvedValueOnce({ code: "CONFLICT", message: "TEST" });
  openCard(2);
  const button = await screen.findByRole("button", { name: "Termin speichern" });
  vi.useFakeTimers();
  fireEvent.click(button);
  await act(() => vi.advanceTimersByTimeAsync(10000));
  const previous = ports.dueDate.mock.calls[0][0];
  const storageKey = "karte:due-date:" + orderId;
  expect(sessionStorage.getItem(storageKey)).toContain(previous.clientEventId);

  await act(async () => late.resolve({ code: "OK" }));
  expect(sessionStorage.getItem(storageKey)).toBeNull();
  await act(async () => fireEvent.click(button));
  expect(ports.dueDate.mock.calls[1][0]).toMatchObject({ expectedVersion: 2 });
  expect(ports.dueDate.mock.calls[1][0].clientEventId).not.toBe(previous.clientEventId);
});

it("gleicht den Auftrag nach einer verspäteten Leseantwort erneut ab", async () => {
  const lateRead = Promise.withResolvers<unknown>();
  openCard(2);
  const button = await screen.findByRole("button", { name: "Termin speichern" });
  ports.load.mockReturnValueOnce(lateRead.promise);
  ports.dueDate.mockRejectedValueOnce(new TypeError("TEST Netzabbruch"));
  vi.useFakeTimers();
  await act(async () => fireEvent.click(button));
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(ports.load).toHaveBeenCalledTimes(2);
  await act(async () => lateRead.resolve({ code: "OK" }));
  expect(ports.load).toHaveBeenCalledTimes(3);
});

it("versucht einen fehlgeschlagenen Abgleich bei erreichbarem Server verzögert erneut", async () => {
  openCard(2);
  const button = await screen.findByRole("button", { name: "Termin speichern" });
  ports.load.mockRejectedValueOnce(new TypeError("TEST Leseantwort fehlt"));
  ports.dueDate.mockRejectedValueOnce(new TypeError("TEST Schreibantwort fehlt"));
  vi.useFakeTimers();
  await act(async () => fireEvent.click(button));
  expect(ports.load).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(ports.load).toHaveBeenCalledTimes(3);
});

it("merkt die Fertigmeldung mit derselben Kennung vor, wenn die Anfrage verspätet ohne Netz scheitert", async () => {
  ports.offlineEnabled = true;
  ports.pendingItem.mockResolvedValueOnce({ code: "QUEUED" });
  const late = Promise.withResolvers<unknown>();
  ports.finishItem.mockReturnValueOnce(late.promise);
  openCard(1, "galvanik");
  const button = await screen.findByRole("button", { name: "Teil fertig melden" });
  vi.useFakeTimers();
  fireEvent.click(button);
  await act(() => vi.advanceTimersByTimeAsync(10000));
  expect(ports.pendingItem).not.toHaveBeenCalled();

  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await act(async () => late.reject(new TypeError("TEST Netzwerkfehler")));
  expect(ports.pendingItem).toHaveBeenCalledExactlyOnceWith("TEST-WERKSTATT", true, ports.finishItem.mock.calls[0][0]);
});

it("bietet die Teil-Fertigmeldung außerhalb der Galvanik nicht an", async () => {
  openCard();
  await screen.findByRole("button", { name: "Termin speichern" });
  expect(screen.queryByRole("button", { name: "Teil fertig melden" })).toBeNull();
});
