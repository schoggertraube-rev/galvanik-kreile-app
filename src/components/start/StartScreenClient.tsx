"use client";

import Image from "next/image";
import { Suspense, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { loginWithCode } from "@/app/actions/auth.actions";
import { reportTabletInput } from "@/lib/auth/sessionInactivity";
import { usePageView } from "@/hooks/usePageView";
import { useHydrated } from "@/hooks/useHydrated";
import { clearPrivateReadStateBeforeLogin } from "@/lib/offline/privateReadCache";
import { OFFLINE_DEVICE_STATUS_COPY, PIN_LOGIN_COPY } from "@/ui/situationCatalog";
import type { StartUserDto } from "@/lib/auth/userDtos";
import { PinEingabe } from "@/ui/kr/PinEingabe";
import styles from "./StartScreenClient.module.css";

const MOBILE_LOGIN_QUERY = "(max-width: 600px) and (pointer: coarse), (max-width: 1023px) and (max-height: 519px) and (orientation: landscape) and (pointer: coarse)";

function subscribeMobileLogin(onChange: () => void) {
  const media = window.matchMedia?.(MOBILE_LOGIN_QUERY);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

function mobileLoginSnapshot() {
  return window.matchMedia?.(MOBILE_LOGIN_QUERY).matches ?? false;
}

function greeting(hour: number) {
  if (hour <= 10) return "Guten Morgen";
  if (hour <= 17) return "Guten Tag";
  return "Guten Abend";
}

function StartContent({
  users,
  loginUnavailable,
  supportReference,
  skippedLogins = 0,
}: {
  users: StartUserDto[];
  loginUnavailable: boolean;
  supportReference?: string;
  skippedLogins?: number;
}) {
  const searchParams = useSearchParams();
  const interactive = useHydrated();
  const mobile = useSyncExternalStore(subscribeMobileLogin, mobileLoginSnapshot, () => false);
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  const [showServerMessage, setShowServerMessage] = useState(true);
  const [pinPending, setPinPending] = useState(false);
  const submittingRef = useRef(false);
  const codeRef = useRef<HTMLDivElement>(null);
  const pinDisabled = !interactive || mobile || loginUnavailable || pinPending || users.length === 0;
  const serverMessage = showServerMessage ? searchParams?.get("message") : null;
  const safeSupportReference = (searchParams?.get("support") ?? supportReference)?.match(/^[0-9a-f-]{36}$/i)?.[0];

  useEffect(() => {
    if (!shaking) return;
    const timer = window.setTimeout(() => setShaking(false), 420);
    return () => window.clearTimeout(timer);
  }, [shaking]);

  async function enterDigit(digit: string) {
    if (pinDisabled || submittingRef.current || pin.length >= 4) return;
    setShowServerMessage(false);
    if (message) setMessage(null);
    const nextPin = `${pin}${digit}`;
    setPin(nextPin);
    if (nextPin.length !== 4) return;
    submittingRef.current = true;
    setPinPending(true);
    try {
      const cleanup = await clearPrivateReadStateBeforeLogin();
      if (cleanup?.code === "UNAVAILABLE") setMessage(OFFLINE_DEVICE_STATUS_COPY.unavailable);
      const tablet = reportTabletInput();
      const result = tablet
        ? await loginWithCode(nextPin, tablet)
        : await loginWithCode(nextPin);
      if (result.ok) {
        window.location.assign("/");
        return;
      }
      setMessage(result.message);
    } catch {
      setMessage(PIN_LOGIN_COPY.incomplete);
    }
    setPin("");
    setShaking(true);
    submittingRef.current = false;
    setPinPending(false);
  }

  function removeDigit() {
    if (submittingRef.current) return;
    setPin((value) => value.slice(0, -1));
    setMessage(null);
  }

  const onDigit = useEffectEvent((digit: string) => void enterDigit(digit));
  const clearLastDigit = useEffectEvent(removeDigit);
  const resetPinFocus = useEffectEvent(() => {
    if (submittingRef.current) return;
    setPin("");
    setMessage(null);
    setShowServerMessage(false);
    codeRef.current?.focus();
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (mobile || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "Escape") {
        event.preventDefault();
        resetPinFocus();
        return;
      }
      if (event.target instanceof HTMLInputElement) return;
      const digit = /^[0-9]$/.test(event.key) ? event.key : /^Numpad([0-9])$/.exec(event.code)?.[1];
      if (digit) {
        event.preventDefault();
        onDigit(digit);
      } else if (event.key === "Backspace") {
        event.preventDefault();
        clearLastDigit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobile]);

  if (mobile) return null;

  return <main className={styles.screen}>
    <section className={styles.loginPanel} aria-labelledby="login-title">
      <header className={styles.heading}>
        <Image className={styles.logo} src="/assets/logo/kreile-wordmark-skyline.svg" alt="Galvanik Kreile" width={260} height={102} priority unoptimized />
        <h1 id="login-title">{greeting(new Date().getHours())}</h1>
        {skippedLogins > 0 ? <p className={styles.error} role="status">{PIN_LOGIN_COPY.wartungAusgeblendet(skippedLogins)}</p> : null}
        {loginUnavailable ? <div className={styles.error} role="alert"><p>{PIN_LOGIN_COPY.nichtVerfuegbar}</p>{safeSupportReference ? <small>Referenz: {safeSupportReference}</small> : null}</div> : null}
      </header>
      <PinEingabe
        laenge={pin.length}
        meldung={message ?? serverMessage}
        gesperrt={pinDisabled}
        schuetteln={shaking}
        punktRef={codeRef}
        tastaturTabIndex={-1}
        onZiffer={(digit) => void enterDigit(digit)}
        onLoeschen={removeDigit}
      />
    </section>
  </main>;
}

export function StartScreenClient({
  users,
  loginUnavailable = false,
  supportReference,
  skippedLogins,
}: {
  users: StartUserDto[];
  loginUnavailable?: boolean;
  supportReference?: string;
  skippedLogins?: number;
}) {
  usePageView();
  return <Suspense fallback={<div className={styles.loading}>{PIN_LOGIN_COPY.laedt}</div>}><StartContent users={users} loginUnavailable={loginUnavailable} supportReference={supportReference} skippedLogins={skippedLogins} /></Suspense>;
}
