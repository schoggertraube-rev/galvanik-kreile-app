import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { appUsers } from "@/db/schema";
import { canUsePinLogin, isAppRole } from "@/lib/auth/authorizationContract";
import type { StartUserDto } from "@/lib/auth/userDtos";
import { createPinLoginHandle } from "@/lib/server/pinLoginHandle";
import { KREILE_TENANT_SLUG } from "@/lib/tenant";

export async function readActiveStartUsers(): Promise<
  | { code: "OK"; users: StartUserDto[]; skipped: number }
  | { code: "UNAVAILABLE" }
> {
  try {
    const rows = await db
      .select({
        id: appUsers.id,
        fullName: appUsers.fullName,
        shortCode: appUsers.shortCode,
        designation: appUsers.designation,
        role: appUsers.role,
        hasPin: sql<boolean>`nullif(${appUsers.pinHash}, '') is not null`,
        maintenance: sql<boolean>`exists (
          select 1 from public.app_user_rights rights
          WHERE rights.tenant_id = ${appUsers.tenantId}
            AND rights.user_id = ${appUsers.id}
            AND rights.bereich = 'wartung'
        )`,
      })
      .from(appUsers)
      .where(and(eq(appUsers.tenantId, KREILE_TENANT_SLUG), eq(appUsers.active, true)))
      .orderBy(appUsers.fullName, appUsers.id);

    const staff: StartUserDto[] = [];
    let skipped = 0;
    for (const row of rows) {
      if (row.maintenance) continue;
      if (!canUsePinLogin(row.role)) {
        if (!isAppRole(row.role)) skipped++;
        continue;
      }
      const name = row.fullName.trim();
      if (!name || !row.hasPin) {
        skipped++;
        continue;
      }
      staff.push({
        loginHandle: createPinLoginHandle(row.id),
        fullName: name,
        shortCode: row.shortCode?.trim() || null,
        designation: row.designation?.trim() ?? "",
        role: row.role,
        emailLoginAvailable: false,
      });
    }
    if (skipped > 0) console.warn(`Anmeldeliste: ${skipped} aktive Login-Zeile(n) wegen unvollständiger Angaben übersprungen.`);

    return {
      code: "OK",
      skipped,
      users: staff,
    };
  } catch {
    return { code: "UNAVAILABLE" };
  }
}
