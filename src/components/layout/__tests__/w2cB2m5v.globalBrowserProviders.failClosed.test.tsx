import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ShellPermissionSnapshot = {
  loading: boolean;
  role: string | null;
  status: "authenticated" | "unauthenticated" | "error";
  error: string | null;
  areas: string[];
  permissions: string[];
  name: string;
  initials: string;
  hasPermission: (permission: string) => boolean;
  hasArea: (area: string) => boolean;
  refreshPermissions: () => Promise<void>;
};

const boundary = vi.hoisted(() => ({
  floatingParkedCall: vi.fn(),
  permissions: {
    loading: false,
    role: "buero",
    status: "authenticated",
    error: null,
    areas: ["auftraege", 'preise','zahlungen','buchhaltung', "einstellungen"],
    permissions: ["perm_view_leitstand", "perm_view_customers"],
    name: "Rolf",
    initials: "R",
    hasPermission: vi.fn((permission: string) =>
      ["perm_view_leitstand", "perm_view_customers"].includes(permission)),
    hasArea: vi.fn((area: string) => ["auftraege", 'preise','zahlungen','buchhaltung', "einstellungen"].includes(area)),
    refreshPermissions: vi.fn(async () => {}),
  } as ShellPermissionSnapshot,
  parkedCallProvider: vi.fn(),
  pathname: { value: "/start" },
  prefetch: vi.fn(),
  push: vi.fn(),
  realtimeSyncProvider: vi.fn(),
}));

function setPermissionSnapshot(role: string, permissions: string[]) {
  const areas = role === "werkstatt"
    ? ["auftraege"]
    : ["auftraege", 'preise','zahlungen','buchhaltung', "einstellungen"];
  const identity = role === "werkstatt"
    ? { name: "Phillip", initials: "P" }
    : role === "admin" || role === "developer"
      ? { name: "Gregor", initials: "G" }
      : { name: "Rolf", initials: "R" };

  boundary.permissions = {
    loading: false,
    role,
    status: "authenticated",
    error: null,
    areas,
    permissions,
    ...identity,
    hasPermission: vi.fn((permission: string) => permissions.includes(permission)),
    hasArea: vi.fn((area: string) => areas.includes(area)),
    refreshPermissions: vi.fn(async () => {}),
  };
}

vi.mock("next/navigation", () => ({
  usePathname: () => boundary.pathname.value,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: boundary.push, prefetch: boundary.prefetch }),
}));
vi.mock("@/lib/auth/PermissionsContext", () => ({
  usePermissions: () => boundary.permissions,
}));
vi.mock("@/app/actions/auth.actions", () => {
  const unexpectedAuthRequest = () => { throw Error("TEST_UNEXPECTED_AUTH_REQUEST"); };
  return {
    getAuthorizationSnapshotAction: unexpectedAuthRequest,
    recordAppSessionActivity: unexpectedAuthRequest,
  };
});
vi.mock("@/app/actions/auth", () => ({
  logout: () => { throw Error("TEST_UNEXPECTED_LOGOUT"); },
}));
vi.mock("@/components/layout/GlobalSearch", () => ({
  GlobalSearch: ({ open }: { open: boolean }) => open ? <div data-testid="global-search-marker" /> : null,
}));
vi.mock("@/components/layout/MoreMenu", () => ({
  MoreMenu: ({ open, werkzeuge }: { open: boolean; werkzeuge?: React.ReactNode }) =>
    open ? <div data-testid="more-menu-marker">{werkzeuge}</div> : null,
}));
vi.mock("@/components/layout/GlobalCreateFlow", () => ({
  requestGlobalCreate: vi.fn(),
}));
vi.mock("@/components/layout/SessionWarningBanner", () => ({
  SessionWarningBanner: ({ show }: { show: boolean }) => (
    <div data-show={String(show)} data-testid="session-warning-marker" />
  ),
}));
vi.mock("@/components/layout/EntityOverlayStack", () => ({
  EntityOverlayStack: () => <div data-testid="entity-overlay-stack-marker" />,
}));
vi.mock("@/components/layout/RealtimeSyncManager", () => ({
  RealtimeSyncProvider: ({ children }: { children: React.ReactNode }) => {
    boundary.realtimeSyncProvider();
    return <div data-testid="realtime-sync-provider-marker">{children}</div>;
  },
}));
vi.mock("@/contexts/ParkedCallContext", () => ({
  ParkedCallProvider: ({ children }: { children: React.ReactNode }) => {
    boundary.parkedCallProvider();
    return <div data-testid="parked-call-provider-marker">{children}</div>;
  },
}));
vi.mock("@/components/telefonnotiz/FloatingParkedCall", () => ({
  FloatingParkedCall: () => {
    boundary.floatingParkedCall();
    return <div data-testid="floating-parked-call-marker" />;
  },
}));

import { KreileAppShell } from "@/components/layout/KreileAppShell";
import styles from "@/components/layout/TargetShell.module.css";

function renderShell(pathname: string, loginHandle?: string) {
  boundary.pathname.value = pathname;
  return render(
    <KreileAppShell betriebsdatum="Di., 01.12." loginHandle={loginHandle} globalCreate={<div data-testid="global-create-marker" />}>
      <div data-testid="children-marker" />
    </KreileAppShell>,
  );
}

function expectRemovedBrowserProvidersAbsent() {
  expect(boundary.realtimeSyncProvider).not.toHaveBeenCalled();
  expect(boundary.parkedCallProvider).not.toHaveBeenCalled();
  expect(boundary.floatingParkedCall).not.toHaveBeenCalled();
  expect(screen.queryByTestId("realtime-sync-provider-marker")).not.toBeInTheDocument();
  expect(screen.queryByTestId("parked-call-provider-marker")).not.toBeInTheDocument();
  expect(screen.queryByTestId("floating-parked-call-marker")).not.toBeInTheDocument();
}

beforeEach(() => {
  vi.clearAllMocks();
  setPermissionSnapshot("buero", ["perm_view_leitstand", "perm_view_customers"]);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("Navigation vorladen", () => {
  it("bindet die statischen Beschriftungen der Owner-Vorlage an die vorhandenen Shell-Bedienelemente", () => {
    renderShell("/");
    expect(screen.getByRole("link", { name: "Zum Inhalt" })).toHaveAttribute("href", "#main");
    expect(document.getElementById("main")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Hauptmenü" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hauptmenü öffnen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Suche öffnen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Konto öffnen" })).toBeInTheDocument();
  });

  it("lädt sichtbare Ziele erst im Leerlauf und je Ziel einmal vor", () => {
    setPermissionSnapshot("buero", ["perm_view_leitstand", "perm_sys_users"]);
    boundary.permissions.hasArea = area => area === "mails";
    const idle = vi.fn<(run: () => void) => number>(() => 1);
    vi.stubGlobal("requestIdleCallback", idle);
    vi.stubGlobal("cancelIdleCallback", vi.fn());
    boundary.prefetch.mockImplementationOnce(() => { throw Error("TEST_PREFETCH"); });

    const view = renderShell("/");
    expect(boundary.prefetch).not.toHaveBeenCalled();
    act(() => idle.mock.calls[0][0]());
    const routes = boundary.prefetch.mock.calls.map(([route]) => route);
    expect(routes).toContain("/orders");
    expect(routes).not.toContain("/customers");
    expect(routes).not.toContain("/settings");
    expect(routes).not.toContain("/nachrichten");
    expect(new Set(routes).size).toBe(routes.length);

    view.rerender(<KreileAppShell betriebsdatum="Di., 01.12."><div /></KreileAppShell>);
    expect(idle).toHaveBeenCalledTimes(1);
    expect(boundary.prefetch).toHaveBeenCalledTimes(routes.length);
  });

  it("plant ohne Anmeldung keinen Vorabruf ein", () => {
    boundary.permissions.status = "unauthenticated";
    const idle = vi.fn();
    vi.stubGlobal("requestIdleCallback", idle);

    renderShell("/");
    expect(idle).not.toHaveBeenCalled();
    expect(boundary.prefetch).not.toHaveBeenCalled();
  });
});

it("gibt beim ersten Laden im Tablet-Hochformat direkt den Handyrahmen frei", () => {
  boundary.pathname.value = "/warendurchlauf";
  vi.stubGlobal("innerWidth", 800);
  vi.stubGlobal("innerHeight", 1165);
  vi.stubGlobal("matchMedia", (query: string) =>
    Object.assign(new EventTarget(), { matches: query === "(pointer: coarse)" }));
  const shell = <KreileAppShell betriebsdatum="Di., 01.12."><div /></KreileAppShell>;
  const container = document.createElement("div");
  container.innerHTML = renderToString(shell);
  const vorMessung = `.${styles.vorGeraetemessung}`;
  expect(container.querySelector(`${vorMessung} > .${styles.geraetLaedt}`)).not.toBeNull();
  expect(container.querySelector(`${vorMessung} > .kr-app`)).not.toBeNull();

  const onRecoverableError = vi.fn();
  render(shell, { container, hydrate: true, onRecoverableError });
  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(container.querySelector(vorMessung)).toBeNull();
  expect(container.querySelector(".kr-app")).toHaveAttribute("data-geraet", "handy");
});

it("übernimmt beim Laden von Dein Tag das Betriebsdatum über Mitternacht", () => {
  boundary.pathname.value = "/";
  vi.stubGlobal("innerWidth", 1440);
  const datum = "Mo., 30.11.";
  const shell = <KreileAppShell betriebsdatum={datum}><div /></KreileAppShell>;
  const container = document.createElement("div");
  document.body.append(container);
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2026-11-30T22:59:59Z"));
    container.innerHTML = renderToString(shell);
    expect(container.querySelector(".kr-datum")?.textContent).toBe(datum);

    vi.setSystemTime(new Date("2026-11-30T23:00:01Z"));
    const onRecoverableError = vi.fn();
    const view = render(shell, { container, hydrate: true, onRecoverableError });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector(".kr-datum")?.textContent).toBe("Di., 01.12.");
    view.unmount();
  } finally {
    container.remove();
    vi.useRealTimers();
  }
});

it("aktualisiert das Betriebsdatum in der geöffneten Hülle nach Mitternacht", () => {
  vi.useFakeTimers();
  vi.stubGlobal("innerWidth", 1440);
  let view: ReturnType<typeof renderShell> | undefined;
  try {
    vi.setSystemTime(new Date("2026-11-30T22:59:59Z"));
    view = renderShell("/");
    expect(view.container.querySelector(".kr-datum")?.textContent).toBe("Mo., 30.11.");
    act(() => vi.advanceTimersByTime(60_000));
    expect(view.container.querySelector(".kr-datum")?.textContent).toBe("Di., 01.12.");
  } finally {
    view?.unmount();
    vi.useRealTimers();
  }
});

describe("W2C-B2M5V global browser provider containment", () => {
  it.each(["/start", "/login"])("keeps %s minimal without global browser providers", (pathname) => {
    renderShell(pathname);

    expect(screen.getByTestId("children-marker")).toBeInTheDocument();
    expect(screen.queryByTestId("entity-overlay-stack-marker")).not.toBeInTheDocument();
    expect(document.querySelector(".kr-app")).not.toBeInTheDocument();
    expect(screen.queryByTestId("session-warning-marker")).not.toBeInTheDocument();
    expect(screen.queryByTestId("global-create-marker")).not.toBeInTheDocument();
    expectRemovedBrowserProvidersAbsent();
  });

  it("keeps the authenticated shell UI while removed browser providers stay inert", () => {
    renderShell("/orders");

    expect(screen.getByTestId("children-marker")).toBeInTheDocument();
    expect(document.querySelector(".kr-app")).toBeInTheDocument();
    expect(screen.getByTestId("session-warning-marker")).toHaveAttribute("data-show", "false");
    expect(screen.getByTestId("entity-overlay-stack-marker")).toBeInTheDocument();
    expect(screen.getByTestId("global-create-marker")).toBeInTheDocument();
    expectRemovedBrowserProvidersAbsent();
  });

  it.each(["meister", "buero", "werkstatt"])(
    "composes the same device-driven shell for authenticated %s",
    (role) => {
      setPermissionSnapshot(role, ["perm_view_leitstand", "perm_view_customers"]);
      renderShell("/orders");

      expect(document.querySelector(".kr-app")).toBeInTheDocument();
      expect(screen.getByTestId("children-marker")).toBeInTheDocument();
      expect(screen.getByTestId("global-create-marker")).toBeInTheDocument();
    },
  );

  it("uses the single permission bootstrap truth for the session warning", () => {
    boundary.permissions.status = "error";
    renderShell("/orders");
    expect(screen.getByTestId("session-warning-marker")).toHaveAttribute("data-show", "true");
  });

  it("keeps release notes reachable alongside the workshop actions on a phone", () => {
    vi.stubGlobal("innerWidth", 375);
    setPermissionSnapshot("werkstatt", ["perm_view_leitstand", "perm_op_status"]);
    renderShell("/warendurchlauf", "synthetic-workshop-nav");

    expect(screen.queryByRole("button", { name: /^Was ist neu/ })).toBeNull();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Hauptmenü" })).getByRole("button", { name: "Weitere Bereiche" }));

    const menu = within(screen.getByTestId("more-menu-marker"));
    expect(menu.getByRole("button", { name: "Fertig melden" })).toBeEnabled();
    expect(menu.getByRole("button", { name: /^Was ist neu/ })).toBeEnabled();
  });

  it("removes unsafe global providers and composes the single app-side entity stack", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/components/layout/KreileAppShell.tsx"),
      "utf8",
    );

    for (const removed of [
      "RealtimeSyncProvider",
      "ParkedCallProvider",
      "FloatingParkedCall",
      "./RealtimeSyncManager",
      "@/contexts/ParkedCallContext",
      "@/components/telefonnotiz/FloatingParkedCall",
      "getSystemStats",
      "isDemoMode",
      "Demo-/Offline Banner",
      "Supabase nicht erreichbar oder deaktiviert",
    ]) expect(source).not.toContain(removed);

    expect(source).toContain("<EntityOverlayStack />");
    expect(source).not.toMatch(/OrderOverlay|CustomerOverlay/);
  });

  it("keeps the touch-tablet navigation out of the desktop sidebar overlap", () => {
    const shellSource = readFileSync(
      resolve(process.cwd(), "src/components/layout/KreileAppShell.tsx"),
      "utf8",
    );
    expect(shellSource).toContain('from "@/ui/kr"');
    expect(shellSource).toContain("<AppShell");
    expect(shellSource).not.toContain("RightNav");
    expect(shellSource).not.toContain("MobileNav");
  });

});
