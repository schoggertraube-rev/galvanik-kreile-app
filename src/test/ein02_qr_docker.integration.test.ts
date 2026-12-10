// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import postgres from "postgres";
import { expect, it, vi } from "vitest";
import { KREILE_TENANT_SLUG } from "@/lib/tenant";

const session = vi.hoisted(() => ({ name: "", value: "" }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => name === session.name ? { value: session.value } : undefined }),
  headers: async () => new Headers(),
}));
vi.mock("next/server", async importOriginal => ({
  ...await importOriginal<typeof import("next/server")>(),
  // Recognition happens after the server response. The test checks original storage.
  after: () => {},
}));

it.skipIf(process.env.KREILE_EIN02_DOCKER !== "1")("speichert erst das bestätigte QR-Original genau einmal", async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (url.hostname !== "127.0.0.1" || url.port !== "55622" || url.pathname !== "/kreile_inventur_20261208"
    || process.env.NEXT_PUBLIC_SUPABASE_URL !== "http://127.0.0.1:55621") {
    throw Error("EIN02_DOCKER_TEST_REQUIRED");
  }

  const db = postgres(url.href, { max: 1, prepare: false });
  try {
    const [actor] = await db<{ id: string; tenant_id: string; full_name: string }[]>`SELECT id::text,tenant_id,full_name
      FROM public.app_users u WHERE u.tenant_id=${KREILE_TENANT_SLUG} AND active AND role='meister'
        AND EXISTS (SELECT 1 FROM public.app_user_rights r
          WHERE r.tenant_id=u.tenant_id AND r.user_id=u.id AND r.bereich='eingang')
      ORDER BY updated_at DESC LIMIT 1`;
    if (!actor) throw Error("EIN02_DOCKER_TEST_ACTOR_MISSING");
    const { COOKIE_NAME, getSecretKey, signAppSession } = await import("@/lib/server/appSession");
    session.name = COOKIE_NAME;
    const issuedAt = Date.now();
    session.value = signAppSession({
      userId: actor.id, tenantId: actor.tenant_id, role: "meister", displayName: actor.full_name,
      issuedAt, expiresAt: issuedAt + 5 * 60_000,
    }, getSecretKey());
    const { saveIntakeDeviceRequestAction: device, prepareIntakeFileAction: prepare,
      finishIntakeFileAction: confirm } = await import("@/app/actions/eingang.actions");
    const { uploadIntakeOriginal } = await import("@/modules/eingang/public");
    const deviceId = randomUUID();
    const counts = async (itemId: string) => (await db`SELECT
      (SELECT count(*)::int FROM public.intake_item WHERE tenant_id=${actor.tenant_id} AND id=${itemId}::uuid) AS entries,
      (SELECT count(*)::int FROM public.intake_file WHERE tenant_id=${actor.tenant_id} AND item_id=${itemId}::uuid) AS files,
      (SELECT count(*)::int FROM public.intake_event WHERE tenant_id=${actor.tenant_id} AND item_id=${itemId}::uuid
        AND art='original_gespeichert') AS originals`)[0];
    async function request(itemId: string) {
      const created = await device({ command: "request", itemId });
      expect(created).toMatchObject({ code: "OK" });
      if (created.code !== "OK" || !created.token) throw Error("EIN02_QR_TOKEN_MISSING");
      const id = created.requests[0].id;
      expect(await device({ command: "accept", token: created.token, deviceId }))
        .toMatchObject({ code: "OK", requests: [{ id, itemId, status: "angenommen" }] });
      return id;
    }
    const leer = { entries: 0, files: 0, originals: 0 };
    const abandoned = randomUUID();
    const abandonedRequest = await request(abandoned);
    expect(await counts(abandoned)).toEqual(leer);
    expect(await device({ command: "end", requestId: abandonedRequest, deviceId, reason: "abgebrochen" }))
      .toMatchObject({ code: "OK", requests: [{ status: "beendet", photoCount: 0 }] });
    expect(await counts(abandoned)).toEqual(leer);

    const expired = randomUUID();
    const expiredRequest = await request(expired);
    await db`UPDATE public.device_request SET erstellt_am=statement_timestamp()-interval '11 minutes',
        ablauf_am=statement_timestamp()-interval '1 minute'
      WHERE id=${expiredRequest}::uuid AND tenant_id=${actor.tenant_id}`;
    expect(await device({ command: "refresh", requestId: expiredRequest }))
      .toMatchObject({ code: "OK", requests: [{ status: "abgelaufen", photoCount: 0 }] });
    expect(await counts(expired)).toEqual(leer);

    const itemId = randomUUID();
    const requestId = await request(itemId);
    const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLp8AAAAASUVORK5CYII=", "base64");
    for (const number of [1, 2]) {
      const fileId = randomUUID();
      const name = "TEST-EIN02-" + number + ".png";
      const mime = "image/png";
      const input = { itemId, fileId, name, mime, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), deviceId };
      const grant = await prepare(input);
      expect(grant.code).toBe("OK");
      if (grant.code !== "OK") throw Error("EIN02_UPLOAD_GRANT_MISSING");
      expect(await counts(itemId)).toEqual(number === 1 ? leer : { entries: 1, files: 1, originals: 1 });
      if (grant.upload) {
        expect((await uploadIntakeOriginal(grant.upload, new File([Uint8Array.from(bytes).buffer], name, { type: mime }))).ok).toBe(true);
      }
      if (number === 1) expect(await counts(itemId)).toEqual(leer);
      expect(await confirm(fileId)).toMatchObject({ code: "OK", capture: { id: itemId } });
      expect(await confirm(fileId)).toMatchObject({ code: "OK", capture: { id: itemId } });
      expect(await counts(itemId)).toEqual({ entries: 1, files: number, originals: number });
    }
    expect(await device({ command: "refresh", requestId }))
      .toMatchObject({ code: "OK", requests: [{ id: requestId, itemId, status: "fotos_da", photoCount: 2 }] });
  } finally {
    await db.end();
  }
}, 30_000);
