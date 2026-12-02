"use client";

import Image from "next/image";
import { ArrowLeft, ArrowRight, KeyRound } from "lucide-react";
import { Suspense, useEffect, useEffectEvent, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { loginWithCode, loginWithPin } from "@/app/actions/auth.actions";
import { reportTabletInput } from "@/lib/auth/sessionInactivity";
import { deriveUserInitials, type StartUserDto } from "@/lib/auth/userDtos";
import { usePageView } from "@/hooks/usePageView";
import { useHydrated } from "@/hooks/useHydrated";
import { clearPrivateReadStateBeforeLogin } from "@/lib/offline/privateReadCache";
import { OFFLINE_DEVICE_STATUS_COPY, PIN_LOGIN_COPY } from "@/ui/situationCatalog";
import { PinEingabe } from "@/ui/kr/PinEingabe";
import { Glasknopf } from "@/ui/kr/design-final/Glasknopf";
import styles from "./StartScreenClient.module.css";

type LoginTarget = { kind: "person"; handle: string } | { kind: "code" };
type StartProps = {
  users: StartUserDto[];
  loginUnavailable?: boolean;
  supportReference?: string;
  skippedLogins?: number;
};

const codeLogin: LoginTarget = { kind: "code" };
const firstName = (user: StartUserDto) => user.fullName.trim().split(/\s+/)[0];

function StartContent({ users, loginUnavailable = false, supportReference, skippedLogins = 0 }: StartProps) {
  const searchParams = useSearchParams();
  const interactive = useHydrated();
  const [target, setTarget] = useState<LoginTarget | null>(() => !users.length && !loginUnavailable ? codeLogin : null);
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  const [showServerMessage, setShowServerMessage] = useState(true);
  const [pinPending, setPinPending] = useState(false);
  const submitting = useRef(false);
  const pinValue = useRef("");
  const field = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLElement>(null);
  const returnTo = useRef<LoginTarget | null>(null);
  const selectedUser = target?.kind === "person" ? users.find(user => user.loginHandle === target.handle) : undefined;
  const pinDisabled = !interactive || loginUnavailable || pinPending;
  const serverMessage = showServerMessage ? searchParams?.get("message") : null;
  const support = (searchParams?.get("support") ?? supportReference)?.match(/^[0-9a-f-]{36}$/i)?.[0];

  useEffect(() => {
    if (!shaking) return;
    const timer = window.setTimeout(() => setShaking(false), 420);
    return () => window.clearTimeout(timer);
  }, [shaking]);

  useEffect(() => {
    if (target) {
      if (interactive && !pinPending) field.current?.focus({ preventScroll: true });
      return;
    }
    const opener = returnTo.current;
    if (!opener) return;
    const previous = opener.kind === "person"
      ? Array.from(stage.current?.querySelectorAll<HTMLButtonElement>("[data-handle]") ?? [])
          .find(button => button.dataset.handle === opener.handle)
      : stage.current?.querySelector<HTMLButtonElement>("[data-code-login]");
    previous?.focus({ preventScroll: true });
    returnTo.current = null;
  }, [target, pinPending, interactive]);

  function updatePin(value: string) {
    pinValue.current = value;
    setPin(value);
  }

  function choose(next: LoginTarget | null) {
    if (submitting.current) return;
    if (next) returnTo.current = next;
    updatePin("");
    setMessage(null);
    setShowServerMessage(false);
    setShaking(false);
    setTarget(next);
  }

  async function acceptPin(value: string, destination: LoginTarget) {
    if (pinDisabled || submitting.current) return;
    if (!/^\d{0,4}$/.test(value)) return;
    setShowServerMessage(false);
    setMessage(null);
    setShaking(false);
    updatePin(value);
    if (value.length !== 4) return;
    submitting.current = true;
    setPinPending(true);
    try {
      const cleanup = await clearPrivateReadStateBeforeLogin();
      if (cleanup?.code === "UNAVAILABLE") setMessage(OFFLINE_DEVICE_STATUS_COPY.unavailable);
      const tablet = reportTabletInput();
      const result = destination.kind === "person"
        ? tablet ? await loginWithPin(destination.handle, value, tablet) : await loginWithPin(destination.handle, value)
        : tablet ? await loginWithCode(value, tablet) : await loginWithCode(value);
      if (result.ok) {
        window.location.assign("/");
        return;
      }
      setMessage(result.message);
    } catch {
      setMessage(PIN_LOGIN_COPY.incomplete);
    }
    updatePin("");
    setShaking(true);
    submitting.current = false;
    setPinPending(false);
  }

  function enterDigit(digit: string) {
    if (pinDisabled || submitting.current) return;
    const destination = target ?? codeLogin;
    if (!target) choose(destination);
    void acceptPin(pinValue.current + digit, destination);
  }

  function removeDigit() {
    if (target) void acceptPin(pinValue.current.slice(0, -1), target);
  }

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof HTMLInputElement && event.target !== field.current) return;
    if (event.key === "Escape" && target && users.length) {
      event.preventDefault();
      choose(null);
      return;
    }
    // The real password field handles typing, editing, autofill and paste natively.
    if (event.target === field.current && (/^\d$/.test(event.key) || event.key === "Backspace")) return;
    const digit = /^\d$/.test(event.key) ? event.key : /^Numpad(\d)$/.exec(event.code)?.[1];
    if (digit) {
      event.preventDefault();
      enterDigit(digit);
    } else if (event.key === "Backspace" && target) {
      event.preventDefault();
      removeDigit();
    }
  });

  useEffect(() => {
    const handler = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const heading = target?.kind === "person" && selectedUser
    ? `PIN für ${firstName(selectedUser)}`
    : target ? PIN_LOGIN_COPY.mitCode : PIN_LOGIN_COPY.personenblatt;

  return (
    <main className={styles.screen}>
      <section ref={stage} className={styles.stage} aria-labelledby="login-title" data-step={target ? "pin" : "personen"}>
        <header className={styles.heading}>
          <Image className={styles.logo} src="/design/bild-cb9d2615.png" alt="Galvanik Kreile" width={80} height={80} priority unoptimized />
          <h1 id="login-title">{heading}</h1>
        </header>
        {loginUnavailable && <p className={styles.error} role="alert">
          {PIN_LOGIN_COPY.nichtVerfuegbar}{support && <small>Referenz: {support}</small>}
        </p>}
        {skippedLogins > 0 && <p className={styles.notice} role="status">{PIN_LOGIN_COPY.wartungAusgeblendet(skippedLogins)}</p>}
        {target ? (
          <>
            <div className={styles.pinGroup} aria-busy={pinPending}>
              <PinEingabe laenge={pin.length} wert={pin} eingabeRef={field}
                onEingabe={value => void acceptPin(value, target)} ohneBildschirmtastatur
                meldung={message ?? serverMessage} gesperrt={pinDisabled} schuetteln={shaking}
                onZiffer={enterDigit} onLoeschen={removeDigit} />
              {pinPending && <span className={styles.pending} role="status">{PIN_LOGIN_COPY.meldetAn}</span>}
            </div>
            {users.length > 0 && <Glasknopf className={styles.secondary} text={PIN_LOGIN_COPY.anderePerson}
              icon={<ArrowLeft />} disabled={pinDisabled} onClick={() => choose(null)} />}
          </>
        ) : (
          <>
            {serverMessage && <p className={styles.error} role="alert">{serverMessage}</p>}
            {users.length > 0 && <div className={styles.people} role="group" aria-label={PIN_LOGIN_COPY.personenleiste}>
              {users.map(user => {
                const name = firstName(user);
                const label = users.some(other => other !== user && firstName(other) === name) ? user.fullName : name;
                const initials = user.shortCode?.trim() || deriveUserInitials(user.fullName);
                return (
                  <Glasknopf key={user.loginHandle} className={styles.person} text={label} bezeichnung={label}
                    icon={<span className={styles.monogram} data-long={initials.length > 3 || undefined}>{initials}</span>}
                    endIcon={<ArrowRight />} title={user.fullName}
                    data-testid={`pin-user-card-${user.loginHandle}`} data-handle={user.loginHandle}
                    disabled={pinDisabled} onClick={() => choose({ kind: "person", handle: user.loginHandle })} />
                );
              })}
            </div>}
            <Glasknopf data-code-login className={styles.secondary} text={PIN_LOGIN_COPY.mitCode} icon={<KeyRound />}
              disabled={pinDisabled} onClick={() => choose(codeLogin)} />
          </>
        )}
      </section>
    </main>
  );
}

export function StartScreenClient(props: StartProps) {
  usePageView();
  return <Suspense fallback={<div className={styles.loading}>{PIN_LOGIN_COPY.laedt}</div>}><StartContent {...props} /></Suspense>;
}
