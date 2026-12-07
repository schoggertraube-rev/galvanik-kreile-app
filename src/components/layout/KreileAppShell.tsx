"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AppShell,
  GlobalesPlus,
  KrApp,
  SuchKopf,
  type Bereich,
  type Geraet,
} from "@/ui/kr";
import { usePermissions } from "@/lib/auth/PermissionsContext";
import { sessionLayoutDevice } from '@/lib/auth/sessionInactivity';
import { useSessionInactivity } from '@/lib/auth/useSessionInactivity';
import { formatiereBetriebsdatum } from '@/lib/domain/workingDays';
import { SessionWarningBanner } from "./SessionWarningBanner";
import { AuthenticatedLoading } from "./AuthenticatedLoading";
import { EntityOverlayStack } from "./EntityOverlayStack";
import { GlobalSearch } from "./GlobalSearch";
import { MoreMenu } from "./MoreMenu";
import { requestGlobalCreate } from "./GlobalCreateFlow";
import styles from "./TargetShell.module.css";
import {WasIstNeu} from './WasIstNeu';
import {DeviceStandStatus} from '@/lib/offline/DeviceStandStatus';
import {OrderScannerButton,OrderScannerDialog} from './OrderScannerDialog';
import {NAVIGATION,sichtbareNavigation} from '@/ui/navigation/register';
import {ORDER_WEEK_NAVIGATION, ORDER_WEEK_ROUTE} from '@/ui/navigation/orders';
import {APP_SHELL_COPY} from '@/ui/allgemeinCopy';

function readDevice(): Geraet {
  // Auf Touch-Tablets nutzt das Hochformat den bestehenden Handyrahmen samt Plattenbibliothek.
  if (window.innerWidth < 1280 && window.innerHeight > window.innerWidth &&
      window.matchMedia?.('(pointer: coarse)').matches) return 'handy';
  return sessionLayoutDevice(window.innerWidth);
}

function subscribeDevice(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
  };
}

const readServerDevice = (): null => null;
const readNavigationRail = () => window.innerWidth >= 1024;
const readServerNavigationRail = () => true;

function subscribeBetriebsdatum(onChange: () => void) {
  const timer = window.setInterval(onChange, 60_000);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
}

function areaForPath(pathname: string): Bereich {
  return NAVIGATION.find(entry=>entry.pfad!==null&&pathname.startsWith(entry.pfad))?.id
    ?? NAVIGATION.find(entry=>entry.pfad===null)!.id;
}

const ROUTES: Record<Bereich,string> = Object.fromEntries(NAVIGATION.map(entry=>[entry.id,entry.route])) as Record<Bereich,string>;

export function KreileAppShell({ children, globalCreate,loginHandle,vorfinalStyle=false,betriebsdatum }: { children: React.ReactNode; globalCreate?: React.ReactNode;loginHandle?:string;vorfinalStyle?:boolean;betriebsdatum:string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const permissions = usePermissions();
  const { hasArea, hasPermission } = permissions;
  const gemessenesGeraet = useSyncExternalStore<Geraet | null>(subscribeDevice, readDevice, readServerDevice);
  const device = gemessenesGeraet ?? "desktop";
  const navigationRail = useSyncExternalStore(subscribeDevice, readNavigationRail, readServerNavigationRail);
  const aktuellesBetriebsdatum = useSyncExternalStore(subscribeBetriebsdatum, formatiereBetriebsdatum, () => betriebsdatum);
  const [searchOpen, setSearchOpen] = useState(false);
  const [scannerOpener, setScannerOpener] = useState<HTMLButtonElement | null>(null);
  const [moreMenu, setMoreMenu] = useState<{oeffner?: HTMLButtonElement} | null>(null);
  const loginOnly = pathname === "/start" || pathname === "/login";
  const canUseShell = permissions.status === "authenticated";
  const sessionInvalid = !permissions.loading && !canUseShell;
  const inactive = useSessionInactivity(loginOnly ? undefined : permissions.inactivity);
  const hidden = useMemo(() => {
    const areas: Bereich[] = [];
    if (!hasArea("mails")) areas.push("nachrichten");
    if (!hasPermission("perm_view_leitstand")) areas.push("werkstatt", "auftraege");
    if (!hasPermission("perm_view_customers")) areas.push("kunden");
    // This existing destination is the price-protected outgoing invoice list.
    if (!hasPermission("perm_view_prices")) areas.push("geld");
    if (!hasPermission("perm_sys_toggles") && !hasPermission("perm_sys_users") && !hasPermission("perm_sys_diag")) areas.push("einstellungen");
    return areas;
  }, [hasArea, hasPermission]);
  const prefetched = useRef(new Set<string>());

  useEffect(() => {
    if (!canUseShell || loginOnly || inactive) {
      prefetched.current.clear();
      return;
    }

    const routes = sichtbareNavigation(hidden).map(({ route }) => route)
      .filter(route => route !== "/settings" && route !== "/nachrichten" && !prefetched.current.has(route));
    if (routes.length === 0) return;

    const prefetchRoutes = () => {
      for (const route of routes) {
        if (prefetched.current.has(route)) continue;
        prefetched.current.add(route);
        try {
          router.prefetch(route);
        } catch {
          // Die normale Navigation lädt das Ziel beim Klick.
          continue;
        }
      }
    };

    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(prefetchRoutes);
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(prefetchRoutes, 1500);
    return () => window.clearTimeout(id);
  }, [canUseShell, hidden, inactive, loginOnly, router]);

  if (loginOnly) return <div className={styles.loginRoot}>{children}</div>;
  if (inactive) return null;

  const financial=(['preise','zahlungen','buchhaltung'] as const).some(area=>permissions.hasArea(area));
  const workshop = permissions.hasArea("auftraege")
    && !financial
    && !permissions.hasArea("einstellungen");
  const canCreate = permissions.hasArea("eingang");

  const go = (target: Bereich | "mehr", oeffner?: HTMLButtonElement) => {
    if (target === "mehr") {
      setMoreMenu({oeffner});
      return;
    }
    // Enter messages/settings as a complete document. WebKit can receive Flight
    // response without committing the client transition after repeated visits.
    if (target === "einstellungen" || target === "nachrichten") {
      window.location.assign(ROUTES[target]);
      return;
    }
    router.push(ROUTES[target]);
  };

  const news = canUseShell && loginHandle ? <WasIstNeu key={loginHandle} loginHandle={loginHandle} geraet={device} onNavigate={path=>{
    if(path==='rein'){requestGlobalCreate();return true;}
    if(path==='/nachrichten'){const event=new CustomEvent('kreile:oeffne',{cancelable:true,detail:{ziel:'nachrichten'}});return !window.dispatchEvent(event);}
    router.push(path);return true;
  }}/> : null;
  const handyBibliothek = device === 'handy' && pathname === '/warendurchlauf';
  const menuTargets = sichtbareNavigation(hidden).filter(entry =>
    (entry.id !== 'tag' || handyBibliothek) && !['werkstatt', 'nachrichten', 'einstellungen'].includes(entry.id));
  const schliesseUndOeffne = (ziel: string) => () => {
    if (device === 'handy' && moreMenu) {
      if (new URL(ziel, window.location.href).href === window.location.href) setMoreMenu(null);
      else window.location.replace(ziel);
      return;
    }
    setMoreMenu(null);
    router.push(ziel);
  };
  const overlay = (werkstattWerkzeuge: ReactNode) => (
    <>
      <MoreMenu open={moreMenu !== null} oeffner={moreMenu?.oeffner} onClose={() => setMoreMenu(null)} ziele={menuTargets} amDock={device === 'handy'}
        werkzeuge={device === 'handy' ? <>{handyBibliothek && <>
          <button type="button" className={styles.moreTile} onClick={() => { setMoreMenu(null); setSearchOpen(true); }}>{APP_SHELL_COPY.searchOpen}</button>
          {permissions.hasPermission('perm_view_leitstand') && <button type="button" className={styles.moreTile} onClick={schliesseUndOeffne(ORDER_WEEK_ROUTE)}>{ORDER_WEEK_NAVIGATION.text}</button>}
        </>}{workshop && werkstattWerkzeuge}{news}</> : null} />
      <GlobalSearch open={searchOpen} onOpenChange={setSearchOpen} />
      <OrderScannerDialog open={scannerOpener !== null} opener={scannerOpener} onOpenChange={open=>{if(!open)setScannerOpener(null);}} />
    </>
  );

  return (
    <>
      <SessionWarningBanner show={sessionInvalid} />
      <div style={{ height: "100dvh" }} className={gemessenesGeraet === null ? styles.vorGeraetemessung : undefined}>
        {gemessenesGeraet === null && <div className={styles.geraetLaedt}><AuthenticatedLoading /></div>}
        <KrApp geraet={device} vorfinal={vorfinalStyle}>
          <AppShell
          geraet={device}
          zustand={permissions.offline24h?<DeviceStandStatus/>:null}
          variante={workshop ? "werkstatt" : "buero"}
          navigationsleiste={navigationRail && device !== 'handy'}
          aktiv={areaForPath(pathname)}
          tageskopf={pathname==='/'}
          werkstattUebersicht={pathname==='/warendurchlauf'}
          kuerzel={permissions.initials || "K"}
          datum={aktuellesBetriebsdatum}
          ausgeblendet={hidden}
          suche={canUseShell ? <SuchKopf platzhalter="Suchen" label={APP_SHELL_COPY.searchOpen} onOeffnen={() => setSearchOpen(true)} /> : <span />}
          neuigkeiten={canUseShell ? <><OrderScannerButton onClick={setScannerOpener}/>{news}</> : null}
          plus={canUseShell && canCreate ? (
            <GlobalesPlus
              onOeffnen={() => requestGlobalCreate()}
            />
          ) : <span />}
          onNav={go}
          onStart={() => router.push("/")}
          onKonto={oeffner => setMoreMenu({oeffner})}
          onNeuerEingang={permissions.hasArea("eingang") ? () => requestGlobalCreate() : undefined}
          onWareRaus={permissions.hasPermission("perm_op_status") ? schliesseUndOeffne("/orders?station=fertig") : undefined}
          onAuftragOeffnen={permissions.hasPermission("perm_view_leitstand") ? () => router.push("/orders") : undefined}
          planungAktiv={pathname === ORDER_WEEK_NAVIGATION.pfad && searchParams?.get('view') === ORDER_WEEK_NAVIGATION.view}
          onPlanung={permissions.hasPermission("perm_view_leitstand") ? () => window.location.assign(ORDER_WEEK_ROUTE) : undefined}
          onMehrarbeit={permissions.hasPermission("perm_op_status") ? schliesseUndOeffne("/warendurchlauf") : undefined}
          onFertigMelden={permissions.hasPermission("perm_op_status") ? schliesseUndOeffne("/warendurchlauf") : undefined}
          ebene={overlay}
          >
            {children}
          </AppShell>
          <EntityOverlayStack />
          {globalCreate}
        </KrApp>
      </div>
    </>
  );
}
