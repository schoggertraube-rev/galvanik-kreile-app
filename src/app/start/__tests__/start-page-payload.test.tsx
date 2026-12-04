import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StartPage from "@/app/start/page";

const ports = vi.hoisted(() => ({
  readActiveStartUsers: vi.fn(),
  readRows: vi.fn(),
  reportProductActorOperationalFailure: vi.fn(),
  loginWithCode: vi.fn(),
  loginWithPin: vi.fn(),
  resolveAuthorization: vi.fn(),
  requestHeaders: new Headers(),
  searchParams: "",
}));

vi.mock("@/lib/server/productActorReadiness", () => ({
  reportProductActorOperationalFailure: ports.reportProductActorOperationalFailure,
}));
vi.mock("@/lib/server/startUserRead", () => ({
  readActiveStartUsers: ports.readActiveStartUsers,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({
  db: { select: () => ({ from: () => ({ where: () => ({ orderBy: ports.readRows }) }) }) },
}));
vi.mock("@/lib/server/pinLoginHandle", () => ({
  createPinLoginHandle: (id: string) => `synthetic-${id}-handle`,
}));
vi.mock("@/lib/server/authorization", () => ({
  resolveAuthorization: ports.resolveAuthorization,
}));
vi.mock("@/hooks/usePageView", () => ({ usePageView: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => ports.requestHeaders }));
vi.mock("next/image", () => ({
  default: ({ alt }: { alt?: string }) => (
    <span aria-label={alt} data-testid="next-image" role="img" />
  ),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(ports.searchParams),
  redirect: (target: string) => { throw Error(`TEST_REDIRECT_TO_${target}`); },
}));
vi.mock("@/app/actions/auth.actions", () => ({
  loginWithCode: ports.loginWithCode,
  loginWithPin: ports.loginWithPin,
}));
vi.mock("@/lib/offline/privateReadCache", () => ({
  clearPrivateReadStateBeforeLogin: vi.fn().mockResolvedValue(undefined),
}));

const activeUsers = [
  { loginHandle: "synthetic-rolf-handle", fullName: "Rolf", shortCode: "RK", designation: "Meister", role: "meister" as const, emailLoginAvailable: false },
  { loginHandle: "synthetic-phillip-handle", fullName: "Phillip", shortCode: "PK", designation: "Werkstatt", role: "werkstatt" as const, emailLoginAvailable: false },
];

async function readStartElement() {
  const element = await StartPage();
  if (!element) throw new Error("TEST_START_ELEMENT_REQUIRED");
  return element;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("StartPage product actor boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ports.readActiveStartUsers.mockResolvedValue({ code: "OK", users: activeUsers, skipped: 0 });
    ports.reportProductActorOperationalFailure.mockReturnValue(
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    );
    ports.loginWithCode.mockResolvedValue({ ok: false, message: "synthetisch" });
    ports.loginWithPin.mockResolvedValue({ ok: false, message: "synthetisch" });
    ports.resolveAuthorization.mockResolvedValue({ ok: false, reason: "NO_SESSION" });
    ports.requestHeaders = new Headers();
    ports.searchParams = "";
  });

  it("redirects only a session accepted by the complete authorization reader", async () => {
    ports.resolveAuthorization.mockResolvedValueOnce({ ok: true });
    await expect(StartPage()).rejects.toThrow("TEST_REDIRECT_TO_/");
    expect(ports.readActiveStartUsers).not.toHaveBeenCalled();
    ports.resolveAuthorization.mockResolvedValueOnce({ ok: false, reason: "INVALID_SESSION" });
    expect((await readStartElement()).props.users).toEqual(activeUsers);
  });

  it("leaves the successful code action response to the single client navigation", async () => {
    ports.requestHeaders.set("next-action", "synthetic-code-action");
    ports.resolveAuthorization.mockResolvedValueOnce({ ok: true });
    await expect(StartPage()).resolves.toBeNull();
    expect(ports.readActiveStartUsers).not.toHaveBeenCalled();
  });

  it("shows the person cards immediately and submits the selected person's PIN", async () => {
    const { readActiveStartUsers } = await vi.importActual<typeof import("@/lib/server/startUserRead")>("@/lib/server/startUserRead");
    ports.readRows.mockResolvedValueOnce([
      { id: "rolf", fullName: "Rolf", shortCode: "RK", designation: "Meister", role: "meister", hasPin: true, maintenance: false },
      { id: "phillip", fullName: "Phillip", shortCode: "PK", designation: "Werkstatt", role: "werkstatt", hasPin: true, maintenance: false },
      { id: "owner", fullName: "martin", shortCode: "GR", role: "developer", hasPin: true, maintenance: false },
      { id: "service", fullName: "TEST Service", role: "admin", hasPin: true, maintenance: true },
    ]);
    ports.readActiveStartUsers.mockImplementationOnce(readActiveStartUsers);
    const element = await readStartElement();
    expect(element.props.users).toEqual(activeUsers);
    expect(element.props.skippedLogins).toBe(0);
    expect(element.props.users[0]).not.toHaveProperty("id");
    expect(element.props.users[0]).not.toHaveProperty("tenantId");
    expect(element.props.users[0]).not.toHaveProperty("email");

    render(element);
    const people = within(screen.getByRole("group", { name: "Wähle dich aus" }));
    const rolf = people.getByRole("button", { name: "Rolf" });
    const phillip = people.getByRole("button", { name: "Phillip" });
    expect(people.getAllByRole("button")).toHaveLength(2);
    expect(rolf).toHaveTextContent("RK");
    expect(phillip).toHaveTextContent("PK");
    expect(screen.queryByLabelText("E-Mail")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mit E-Mail anmelden" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Vierstellige PIN")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "1" })).not.toBeInTheDocument();

    fireEvent.click(phillip);
    expect(screen.getByRole("heading", { name: "PIN für Phillip" })).toBeVisible();
    expect(screen.getByLabelText("Vierstellige PIN")).toHaveFocus();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    for (const digit of "1836") fireEvent.click(screen.getByRole("button", { name: digit }));
    await waitFor(() => expect(ports.loginWithPin).toHaveBeenCalledExactlyOnceWith("synthetic-phillip-handle", "1836"));
    expect(ports.loginWithCode).not.toHaveBeenCalled();
    expect(await screen.findByText("synthetisch")).toBeVisible();
  });

  it("accepts NumLock-off numpad codes, deletes with Backspace and submits exactly once", async () => {
    ports.loginWithCode.mockReturnValue(new Promise(() => {}));
    render(await StartPage());

    fireEvent.keyDown(window, { key: "End", code: "Numpad4" });
    expect(screen.getByLabelText("1 von 4 Stellen eingegeben")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Backspace", code: "Backspace" });
    expect(screen.getByLabelText("0 von 4 Stellen eingegeben")).toBeInTheDocument();
    for (const digit of ["4", "1", "8", "6"]) {
      fireEvent.keyDown(window, { key: "Unidentified", code: `Numpad${digit}` });
    }
    await waitFor(() => expect(ports.loginWithCode).toHaveBeenCalledExactlyOnceWith("4186"));
    fireEvent.keyDown(window, { key: "Unidentified", code: "Numpad9" });
    expect(ports.loginWithCode).toHaveBeenCalledTimes(1);
  });

  it("opens the number pad after person selection and returns to that person on a handset", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    render(await StartPage());
    const login = within(screen.getByRole("main"));
    expect(login.queryByRole("button", { name: "1" })).not.toBeInTheDocument();
    fireEvent.click(login.getByRole("button", { name: "Rolf" }));
    const digit = login.getByRole("button", { name: "1" });
    expect(digit).toBeEnabled();
    fireEvent.click(digit);
    expect(login.getByLabelText("1 von 4 Stellen eingegeben")).toBeVisible();
    fireEvent.click(login.getByRole("button", { name: "Andere Person" }));
    expect(login.getByRole("button", { name: "Rolf" })).toHaveFocus();
    expect(login.queryByLabelText("Vierstellige PIN")).not.toBeInTheDocument();
    expect(ports.loginWithCode).not.toHaveBeenCalled();
    expect(ports.loginWithPin).not.toHaveBeenCalled();
  });

  it("keeps URL errors on the code view and ignores the former email mode", async () => {
    ports.searchParams = "message=Code+falsch&mode=email";
    render(await StartPage());
    expect(screen.getByRole("alert")).toHaveTextContent("Code falsch");
    expect(screen.queryByLabelText("E-Mail")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mit Code anmelden" }));
    fireEvent.click(screen.getByRole("button", { name: "1" }));
    expect(screen.queryByText("Code falsch")).not.toBeInTheDocument();
  });

  it("disables the code login and exposes only a correlation reference on readiness failure", async () => {
    ports.readActiveStartUsers.mockResolvedValue({ code: "UNAVAILABLE" });
    const element = await readStartElement();
    expect(element.props.users).toEqual([]);
    expect(element.props.loginUnavailable).toBe(true);

    render(element);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Die Anmeldung ist gerade nicht erreichbar. Versuch es in einer Minute noch einmal.",
    );
    expect(screen.getAllByRole("button").every((button) => button.hasAttribute("disabled"))).toBe(true);
  });

  it("shows a maintenance notice when active login rows were skipped", async () => {
    ports.readActiveStartUsers.mockResolvedValue({ code: "OK", users: activeUsers, skipped: 2 });
    render(await StartPage());
    expect(screen.getByRole("status")).toHaveTextContent("2 Logins sind ausgeblendet, weil Angaben fehlen. Die Wartung ergänzt sie in den Einstellungen.");
  });

  it("fails closed and records a safe operational reference on an unexpected read error", async () => {
    ports.readActiveStartUsers.mockRejectedValue(new Error("synthetic failure"));
    const element = await readStartElement();
    expect(element.props).toMatchObject({
      users: [],
      loginUnavailable: true,
      supportReference: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    });
    expect(ports.reportProductActorOperationalFailure).toHaveBeenCalledWith(
      "PIN_LOGIN_SURFACE_UNAVAILABLE",
    );
  });

  it("keeps successful routing behind the shared server contract", () => {
    const root = process.cwd();
    const codeAuth = readFileSync(path.join(root, "src/components/start/StartScreenClient.tsx"), "utf8");
    const rootPage = readFileSync(path.join(root, "src/app/page.tsx"), "utf8");
    expect(codeAuth).toContain("loginWithCode");
    expect(codeAuth).toContain('window.location.assign("/")');
    expect(rootPage).toContain("resolveAuthorization");
    expect(rootPage).toContain('hasAuthorizationArea(authorization, "wartung")');
    expect(rootPage).toContain("<HomeAppAdapter");
    expect(rootPage).not.toMatch(/authorization\.role\s*(?:===|!==)/);
  });
});
