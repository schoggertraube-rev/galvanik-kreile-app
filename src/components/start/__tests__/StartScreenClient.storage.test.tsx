// Isolated rendering of the actual login consumer; the real PIN Action/Auth/DB
// and native browser failures are covered by offline_login_storage.browser.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StartScreenClient } from "../StartScreenClient";
import { OFFLINE_DEVICE_STATUS_COPY } from "@/ui/situationCatalog";

const ports = vi.hoisted(() => ({
  code: vi.fn(() => new Promise(() => {})),
  pin: vi.fn(() => new Promise(() => {})),
}));

vi.mock("@/hooks/usePageView", () => ({ usePageView: () => {} }));
vi.mock("@/hooks/useHydrated", () => ({ useHydrated: () => true }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/app/actions/auth.actions", () => ({
  loginWithCode: ports.code,
  loginWithPin: ports.pin,
}));

const users = [{
  loginHandle: "TEST-synthetic-handle",
  fullName: "TEST storage",
  designation: "TEST",
  role: "meister" as const,
  emailLoginAvailable: false,
}];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  ports.code.mockClear();
  ports.pin.mockClear();
});

it("shows the canonical storage warning while the code request still starts exactly once", async () => {
  vi.stubGlobal("indexedDB", undefined);
  render(<StartScreenClient users={users} />);
  for (const digit of ["7", "6", "5", "4"]) fireEvent.keyDown(window, { key: digit });
  await waitFor(() => expect(ports.code).toHaveBeenCalledExactlyOnceWith("7654"));
  expect(screen.getByRole("alert")).toHaveTextContent(OFFLINE_DEVICE_STATUS_COPY.unavailable);
  fireEvent.keyDown(window, { key: "4" });
  expect(ports.code).toHaveBeenCalledTimes(1);
});

it("cancels the rejected code animation timer when the sign-in screen is closed", async () => {
  vi.stubGlobal("indexedDB", undefined);
  ports.code.mockResolvedValueOnce({ ok: false, message: "TEST Code abgelehnt" });
  const setTimeout = vi.spyOn(window, "setTimeout");
  const clearTimeout = vi.spyOn(window, "clearTimeout");
  const { unmount } = render(<StartScreenClient users={users} />);

  for (const digit of "7654") fireEvent.keyDown(window, { key: digit });
  await screen.findByText("TEST Code abgelehnt");
  const timerIndex = await waitFor(() => {
    const index = setTimeout.mock.calls.findIndex(([, delay]) => delay === 420);
    expect(index).toBeGreaterThanOrEqual(0);
    return index;
  });
  const animationTimer = setTimeout.mock.results[timerIndex]?.value;

  unmount();
  expect(clearTimeout).toHaveBeenCalledWith(animationTimer);
});

it("submits the selected person's PIN on a handset even when storage is unavailable", async () => {
  vi.stubGlobal("indexedDB", undefined);
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  render(<StartScreenClient users={users} />);

  fireEvent.click(screen.getByRole("button", { name: "TEST" }));
  for (const digit of "7654") fireEvent.click(screen.getByRole("button", { name: digit }));

  await waitFor(() => expect(ports.pin).toHaveBeenCalledExactlyOnceWith(users[0].loginHandle, "7654"));
  expect(screen.getByRole("alert")).toHaveTextContent(OFFLINE_DEVICE_STATUS_COPY.unavailable);
  expect(ports.code).not.toHaveBeenCalled();
});
