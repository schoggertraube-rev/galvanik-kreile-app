'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePermissions } from '@/lib/auth/PermissionsContext';
import { isAppRole } from '@/lib/auth/authorizationContract';
import { readDevicePortResponse } from '@/lib/offline/devicePortRead';
import { readCacheScopeMarker } from '@/lib/offline/cacheScopeMarker';
import type { TodayDashboard } from '@/lib/server/todayDashboard';
import { reportProtocolClientError } from '@/modules/logging/public';
import { OfficeHomeClient, type OfficeHomePorts } from './OfficeHomeClient';

export function TodayDeviceFirst({ ports, children }: { ports: OfficeHomePorts; children: ReactNode }) {
  const { offlineScope, offline24h, role, loading, hasArea } = usePermissions();
  const [stand, setStand] = useState<{
    scope: string; login: string; serverReadAt: string; dashboard: TodayDashboard;
  } | null>(null);

  useEffect(() => {
    if (!offlineScope || !offline24h) return;
    let active = true;
    void readDevicePortResponse(offlineScope, offline24h, { port: 'today.u3', objectId: 'today' }).then((result) => {
      if (!active) return;
      if (result.code === 'SOURCE_INCOMPLETE' && 'reason' in result && result.reason === 'PORT_VERSION') {
        reportProtocolClientError('TODAY_DEVICE_FIRST_FORMAT');
      }
      if (result.code !== 'OK' || result.value.port !== 'today.u3') return;
      const { response, serverReadAt, sourceLoginScope } = result.value;
      setStand({ scope: offlineScope, login: sourceLoginScope, serverReadAt, dashboard: response as TodayDashboard });
    });
    return () => { active = false; };
  }, [offlineScope, offline24h]);

  if (!stand || loading || !offline24h || stand.scope !== offlineScope || stand.login !== readCacheScopeMarker() || !isAppRole(role)) return children;

  // Der Server liefert invoiceMoney nur für einen Tagesstand mit Zahlungsrecht.
  if (stand.dashboard.invoiceMoney && !hasArea('zahlungen')) return children;

  const canWorkOrders = hasArea('auftraege');
  return <OfficeHomeClient ports={ports} standVom={stand.serverReadAt} model={{
    kind: 'partial', projection: null, role, dashboard: stand.dashboard,
    canCreateOrder: hasArea('eingang'), canWorkOrders, canDelegate: canWorkOrders,
  }} />;
}
