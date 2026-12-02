import { KREILE_TENANT_SLUG } from "@/lib/tenant";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ports = vi.hoisted(() => ({
  resolveAuthorization: vi.fn(),
  getOperationalOrders: vi.fn(),
  getOperationalOrderCount: vi.fn(),
  execute: vi.fn(),
  withTransaction: vi.fn(),
  noStore: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_noStore: ports.noStore }));
vi.mock("@/lib/server/authorization", () => ({
  resolveAuthorization: ports.resolveAuthorization,
}));
vi.mock("@/lib/server/operationalOrders", () => ({
  getOperationalOrders: ports.getOperationalOrders,
  getOperationalOrderCount: ports.getOperationalOrderCount,
}));
vi.mock("@/lib/server/privilegedDb", () => ({
  withPrivilegedTenantTransaction: ports.withTransaction,
}));
vi.mock("@/lib/server/commands/orderStationCommand", () => ({
  transitionWareneingangToGalvanik: vi.fn(),
}));

const snapshot = (role: "readonly" | "buero" = "readonly") => ({
  userId: `${role}-user`,
  tenantId: "tenant-a",
  displayName: role,
  role,
  permissions: ["perm_view_leitstand"] as const,
  active: true as const,
});

function parseSource(fileName: string, source: string) {
  return ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function findFunction(sourceFile: ts.SourceFile, name: string): ts.FunctionDeclaration {
  const declaration = sourceFile.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === name,
  );
  if (!declaration?.body) throw new Error(`Missing function: ${name}`);
  return declaration;
}

function findObjectMethod(sourceFile: ts.SourceFile, name: string): ts.MethodDeclaration {
  let found: ts.MethodDeclaration | undefined;
  const visit = (node: ts.Node) => {
    if (
      ts.isMethodDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name
    ) {
      found = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  if (!found?.body) throw new Error(`Missing object method: ${name}`);
  return found;
}

function callPositions(
  sourceFile: ts.SourceFile,
  root: ts.Node,
  identifier: string,
  dynamicModule?: string,
) {
  const positions: number[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const [argument] = node.arguments;
      const identifierCall =
        ts.isIdentifier(node.expression) && node.expression.text === identifier;
      const dynamicImport =
        dynamicModule !== undefined &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        argument !== undefined &&
        ts.isStringLiteral(argument) &&
        argument.text === dynamicModule;
      if (identifierCall || dynamicImport) positions.push(node.getStart(sourceFile));
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return positions;
}

function stripSqlComments(sql: string) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ");
}

function findDynamicImportBinding(
  sourceFile: ts.SourceFile,
  root: ts.Node,
  importedName: string,
) {
  const matches: Array<{ importCall: ts.CallExpression; localName: string }> = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined &&
      ts.isAwaitExpression(node.initializer) &&
      ts.isCallExpression(node.initializer.expression)
    ) {
      const importCall = node.initializer.expression;
      const [argument] = importCall.arguments;
      if (
        importCall.expression.kind === ts.SyntaxKind.ImportKeyword &&
        argument !== undefined &&
        ts.isStringLiteral(argument) &&
        argument.text === "@/lib/server/operationalOrders"
      ) {
        for (const element of node.name.elements) {
          const exportedName = element.propertyName && ts.isIdentifier(element.propertyName)
            ? element.propertyName.text
            : ts.isIdentifier(element.name)
              ? element.name.text
              : undefined;
          if (exportedName === importedName && ts.isIdentifier(element.name)) {
            matches.push({ importCall, localName: element.name.text });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

function directExecutedSqlTemplates(sourceFile: ts.SourceFile, root: ts.Node) {
  const templates: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "tx" &&
      node.expression.name.text === "execute" &&
      node.arguments.length === 1
    ) {
      const [query] = node.arguments;
      if (
        query !== undefined &&
        ts.isTaggedTemplateExpression(query) &&
        ts.isIdentifier(query.tag) &&
        query.tag.text === "sql"
      ) {
        templates.push(query.template.getText(sourceFile));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return templates;
}

describe("W4 operational order read actions", () => {
  beforeAll(async () => {
    await import("../orders.actions");
    await import("@/lib/server/orderCardRead");
  }, 30_000);

  beforeEach(() => {
    vi.resetAllMocks();
    ports.resolveAuthorization.mockResolvedValue({ ok: true, data: snapshot() });
    ports.getOperationalOrders.mockResolvedValue([]);
    ports.getOperationalOrderCount.mockResolvedValue(0);
    ports.execute.mockResolvedValue([]);
    ports.withTransaction.mockImplementation(async (_authorization, work) => work({ execute: ports.execute }));
  });

  it("combines the tenant-bound order and KV sources for the register filter", async () => {
    const authorization = {
      ...snapshot("buero"),
      userId: "11111111-1111-4111-8111-111111111111",
    };
    ports.resolveAuthorization.mockResolvedValueOnce({ ok: true, data: authorization });
    ports.getOperationalOrders.mockResolvedValueOnce([{
      id: "order-1",
      orderNumber: "A-2026-0001",
      customerId: "customer-1",
      customerName: "Kunde A",
      title: "Auftrag A",
      dueDate: "2026-11-05",
      status: "in_progress",
      createdAt: "2026-10-26T10:00:00.000Z",
    }]);
    ports.execute.mockResolvedValueOnce([{
      quote_id: "44444444-4444-4444-8444-444444444444",
      shipping_included: false,
      tenant_id: authorization.tenantId,
      quote_number: "KV-2026-0001",
      customer_id: "33333333-3333-4333-8333-333333333333",
      customer_number: "K-2026-0002",
      customer_display_name: "Kunde B",
      status: "draft",
      version: 1,
      currency: "EUR",
      due_date: "2026-11-06",
      valid_until: null,
      intake_term_status: null,
      intake_source: null,
      note: null,
      total_net_cents: 1000,
      linked_order_id: null,
      created_by: authorization.userId,
      actor_display_name: "Büro",
      created_at: "2026-10-27T09:00:00.000Z",
      updated_at: "2026-10-27T10:00:00.000Z",
      converted_at: null,
      positions: [{
        id: "55555555-5555-4555-8555-555555555555",
        position: 1,
        name: "Teil B",
        quantity: 1,
        material: null,
        surfaceRequested: "Verzinken",
        unitPriceCents: 1000,
        lineTotalCents: 1000,
      }],
      integrity_ok: true,
    }]);
    const { getOrderRegisterDb } = await import("../orders.actions");

    await expect(getOrderRegisterDb()).resolves.toEqual({
      ok: true,
      data: [
        expect.objectContaining({ kind: "QUOTE", id: "44444444-4444-4444-8444-444444444444", reference: "KV-2026-0001", title: "Teil B" }),
        expect.objectContaining({ kind: "ORDER", id: "order-1", reference: "A-2026-0001", title: "Auftrag A" }),
      ],
    });
    expect(ports.getOperationalOrders).toHaveBeenCalledWith(authorization, undefined, expect.any(Function));
    expect(ports.withTransaction).toHaveBeenCalledWith({
      tenantId: authorization.tenantId,
      userId: authorization.userId,
      capabilities: {
        canCreateQuote: false,
        canReadQuote: true,
        canUpdateQuote: false,
        canConvertQuote: false,
      },
    }, expect.any(Function));
    expect(ports.execute).toHaveBeenCalledOnce();
  });

  it("reads only the selected aggregate and rejects an injected filter contract", async () => {
    const { getOrderRegisterDb } = await import("../orders.actions");

    await expect(getOrderRegisterDb({ filter: "QUOTE" })).resolves.toEqual({ ok: true, data: [] });
    expect(ports.getOperationalOrders).not.toHaveBeenCalled();
    expect(ports.withTransaction).toHaveBeenCalledOnce();

    vi.clearAllMocks();
    ports.resolveAuthorization.mockResolvedValue({ ok: true, data: snapshot() });
    ports.getOperationalOrders.mockResolvedValue([]);
    ports.execute.mockResolvedValue([]);
    ports.withTransaction.mockImplementation(async (_authorization, work) => work({ execute: ports.execute }));
    await expect(getOrderRegisterDb({ filter: "ORDER" })).resolves.toEqual({ ok: true, data: [] });
    expect(ports.getOperationalOrders).toHaveBeenCalledOnce();
    expect(ports.withTransaction).not.toHaveBeenCalled();

    vi.clearAllMocks();
    await expect(getOrderRegisterDb({ filter: "QUOTE", tenantId: "tenant-b" } as never)).resolves.toEqual({
      ok: false,
      error: "VALIDATION_ERROR",
      message: "Auftragsfilter ist ungültig.",
    });
    expect(ports.resolveAuthorization).not.toHaveBeenCalled();
    expect(ports.getOperationalOrders).not.toHaveBeenCalled();
    expect(ports.withTransaction).not.toHaveBeenCalled();
  });

  it("fails the combined register closed instead of returning a partial order list", async () => {
    ports.getOperationalOrders.mockResolvedValueOnce([{
      id: "order-1",
      orderNumber: "A-2026-0001",
      customerId: "customer-1",
      customerName: "Kunde A",
      title: "Auftrag A",
      dueDate: "2026-11-05",
      status: "in_progress",
      createdAt: "2026-10-26T10:00:00.000Z",
    }]);
    ports.execute.mockResolvedValueOnce([{
      quote_id: "44444444-4444-4444-8444-444444444444",
      tenant_id: "tenant-a",
      integrity_ok: false,
    }]);
    const { getOrderRegisterDb } = await import("../orders.actions");

    await expect(getOrderRegisterDb()).resolves.toEqual({
      ok: false,
      error: "DB_ERROR",
      message: "Aufträge und KVs konnten nicht gemeinsam sicher geladen werden.",
    });
  });

  it.each(["readonly", "buero"] as const)(
    "allows %s to read only through the resolved tenant snapshot",
    async (role) => {
      const authorization = snapshot(role);
      ports.resolveAuthorization.mockResolvedValueOnce({ ok: true, data: authorization });
      const { getOrdersDb } = await import("@/lib/server/ordersListRead");

      await expect(getOrdersDb()).resolves.toEqual({ ok: true, data: [],serverReadAt:expect.any(String),cacheLoginScope:undefined });

      expect(ports.resolveAuthorization).toHaveBeenCalledOnce();
      expect(ports.getOperationalOrders).toHaveBeenCalledWith(authorization, undefined, expect.any(Function));
      expect(ports.resolveAuthorization.mock.invocationCallOrder[0]).toBeLessThan(
        ports.getOperationalOrders.mock.invocationCallOrder[0],
      );
    },
  );

  it("uses the same guarded port contract for a safe count", async () => {
    const authorization = snapshot("buero");
    ports.resolveAuthorization.mockResolvedValueOnce({ ok: true, data: authorization });
    ports.getOperationalOrderCount.mockResolvedValueOnce(7);
    const { getOrderCountDb } = await import("../orders.actions");

    await expect(getOrderCountDb()).resolves.toEqual({ ok: true, data: { count: 7 } });
    expect(ports.getOperationalOrderCount).toHaveBeenCalledWith(authorization);
  });

  it("keeps session, capability, resolver, and query failures neutral and outside the read port", async () => {
    const { getOrdersDb } = await import("@/lib/server/ordersListRead");

    ports.resolveAuthorization.mockResolvedValueOnce({
      ok: false,
      reason: "INVALID_SESSION",
      message: "raw resolver detail",
    });
    await expect(getOrdersDb()).resolves.toEqual({
      ok: false,
      error: "UNAUTHORIZED",
      message: "Sitzung oder Berechtigung ist nicht verfügbar.",
      serverReadAt:expect.any(String),cacheLoginScope:undefined,
    });

    ports.resolveAuthorization.mockResolvedValueOnce({
      ok: true,
      data: { ...snapshot(), permissions: [] },
    });
    await expect(getOrdersDb()).resolves.toEqual({
      ok: false,
      error: "FORBIDDEN",
      message: "Auftragsansicht ist nicht erlaubt.",
      serverReadAt:expect.any(String),cacheLoginScope:undefined,
    });

    ports.resolveAuthorization.mockRejectedValueOnce(new Error("raw resolver throw"));
    await expect(getOrdersDb()).resolves.toEqual({
      ok: false,
      error: "DB_ERROR",
      message: "Auftragsdaten sind derzeit nicht verfügbar.",
    });

    expect(ports.getOperationalOrders).not.toHaveBeenCalled();

    ports.resolveAuthorization.mockResolvedValueOnce({ ok: true, data: snapshot() });
    ports.getOperationalOrders.mockRejectedValueOnce(new Error("raw query detail"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const result = await getOrdersDb();
    errorSpy.mockRestore();
    expect(result).toEqual({
      ok: false,
      error: "DB_ERROR",
      message: "Auftragsdaten konnten nicht sicher geladen werden.",
    });
    expect(result).not.toHaveProperty("details");
  });

  it("accepts no tenant argument and ignores an adversarial runtime argument", async () => {
    const { getOrdersDb } = await import("@/lib/server/ordersListRead");
    const adversarialCall = getOrdersDb as unknown as (
      input: { tenantId: string },
    ) => ReturnType<typeof getOrdersDb>;

    await expect(adversarialCall({ tenantId: "tenant-b" })).resolves.toEqual({
      ok: true,
      data: [],serverReadAt:expect.any(String),cacheLoginScope:undefined,
    });
    expect(ports.getOperationalOrders).toHaveBeenCalledWith(snapshot(), undefined, expect.any(Function));
    expect(ports.getOperationalOrders).not.toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: "tenant-b" }),
      undefined,
      expect.any(Function),
    );
  });

  it.each([["?stufe=basis", "getOrdersBaseDb"], ["", "getOrdersDb"]] as const)(
    "serves the existing authorized result at %s",
    async (query, reader) => {
      const { GET } = await import("@/app/api/lesen/auftraege/route");
      const readers = await import("@/lib/server/ordersListRead");
      const row = { id: "TEST-order", orderNumber: "TEST-A-1", station: "angenommen" };
      ports.getOperationalOrders.mockResolvedValue([row]);
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        const result = await readers[reader]();
        const response = await GET(new Request("http://localhost/api/lesen/auftraege" + query));
        expect(response.status).toBe(200);
        expect(response.headers.get("Cache-Control")).toBe("private, no-store");
        expect(response.headers.get("Vary")).toBe("Cookie");
        expect(await response.text()).toBe(JSON.stringify(result));
        expect(ports.getOperationalOrders.mock.calls.at(-1)?.[1]).toEqual(query ? { purpose: "today" } : undefined);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("keeps list failures private and distinguishes session, rights, and availability", async () => {
    const { GET } = await import("@/app/api/lesen/auftraege/route");
    const request = new Request("http://localhost/api/lesen/auftraege");
    ports.resolveAuthorization
      .mockResolvedValueOnce({ ok: false, reason: "INVALID_SESSION" })
      .mockResolvedValueOnce({ ok: true, data: { ...snapshot(), permissions: [] } })
      .mockRejectedValueOnce(new Error("TEST database failure"));
    for (const [status, error] of [[401, "UNAUTHORIZED"], [403, "FORBIDDEN"], [503, "DB_ERROR"]] as const) {
      const response = await GET(request);
      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ ok: false, error });
    }
    expect(ports.getOperationalOrders).not.toHaveBeenCalled();
  });

  it("aborts the list request when the page is left", async () => {
    const { fetchOrdersList } = await import("@/lib/offline/ordersListClient");
    const fetchList = vi.spyOn(globalThis, "fetch").mockImplementation((_url, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(new DOMException("TEST navigation", "AbortError")));
      }),
    );
    try {
      const loading = fetchOrdersList("basis");
      expect(fetchList).toHaveBeenCalledWith("/api/lesen/auftraege?stufe=basis", {
        credentials: "same-origin",
        signal: expect.any(AbortSignal),
      });
      window.dispatchEvent(new Event("pagehide"));
      await expect(loading).rejects.toHaveProperty("name", "AbortError");
    } finally {
      fetchList.mockRestore();
    }
  });

  it("source-locks post-guard dynamic loading, one uncached v1 reader, and no repository fallback", async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    const [actions, list, adapter, reader, repository] = await Promise.all([
      readFile(path.join(root, "app/actions/orders.actions.ts"), "utf8"),
      readFile(path.join(root, "lib/server/ordersListRead.ts"), "utf8"),
      readFile(path.join(root, "lib/server/operationalOrders.ts"), "utf8"),
      readFile(path.join(root, "lib/server/orderStationRead.ts"), "utf8"),
      readFile(path.join(root, "lib/repositories/ordersRepository.ts"), "utf8"),
    ]);

    const actionSource = parseSource("orders.actions.ts", actions);
    const listSource = parseSource("ordersListRead.ts", list);
    for (const [source, functionName, readerName] of [
      [listSource, "getOrdersDb", "getOperationalOrders"],
      [listSource, "getOrdersBaseDb", "getOperationalOrders"],
      [actionSource, "getOrderCountDb", "getOperationalOrderCount"],
    ] as const) {
      const hasStaticReaderImport = source.statements.some((statement) =>
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === "@/lib/server/operationalOrders");
      expect(hasStaticReaderImport).toBe(false);

      const fn = findFunction(source, functionName);
      const guard = callPositions(source, fn, "resolveOperationalReadAuthorization");
      const dynamicBinding = findDynamicImportBinding(source, fn, readerName);
      const readerCalls = callPositions(source, fn, dynamicBinding.localName);
      expect(guard).toHaveLength(1);
      expect(readerCalls).toHaveLength(1);
      expect(guard[0]).toBeLessThan(dynamicBinding.importCall.getStart(source));
      expect(dynamicBinding.importCall.getStart(source)).toBeLessThan(readerCalls[0]);
    }
    const actionStringLiterals: string[] = [];
    const visitAction = (node: ts.Node) => {
      if (ts.isStringLiteral(node)) actionStringLiterals.push(node.text);
      ts.forEachChild(node, visitAction);
    };
    visitAction(actionSource);
    visitAction(listSource);
    expect(actionStringLiterals).not.toContain(KREILE_TENANT_SLUG);

    const adapterSource = parseSource("operationalOrders.ts", adapter);
    expect(
      adapterSource.statements.some(
        (statement) =>
          ts.isImportDeclaration(statement) &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.moduleSpecifier.text === "server-only",
      ),
    ).toBe(true);
    const adapterFunctions = adapterSource.statements
      .filter(ts.isFunctionDeclaration)
      .map((declaration) => declaration.name?.text);
    expect(adapterFunctions).not.toContain("getOperationalOrdersByStation");
    expect(adapterFunctions).not.toContain("getOperationalOrdersReadyForStation");
    expect(adapterFunctions).not.toContain("getOperationalOrdersForCustomer");
    const adapterIdentifiers: string[] = [];
    const visitAdapter = (node: ts.Node) => {
      if (ts.isIdentifier(node)) adapterIdentifiers.push(node.text);
      ts.forEachChild(node, visitAdapter);
    };
    visitAdapter(adapterSource);
    for (const forbiddenIdentifier of [
      "_ordersCache",
      "CACHE_TTL_MS",
      "invalidateOperationalOrdersCache",
    ]) {
      expect(adapterIdentifiers).not.toContain(forbiddenIdentifier);
    }

    const readerSource = parseSource("orderStationRead.ts", reader);
    for (const functionName of [
      "readTenantOperationalOrders",
      "readTenantOperationalOrderCount",
    ]) {
      const fn = findFunction(readerSource, functionName);
      const queryTemplates = directExecutedSqlTemplates(readerSource, fn);
      expect(queryTemplates).toHaveLength(1);
      expect(
        queryTemplates.some((template) =>
          /\bFROM\s+private\.v_operational_station_queue_v1\b/i.test(
            stripSqlComments(template),
          ),
        ),
      ).toBe(true);
    }

    const repositorySource = parseSource("ordersRepository.ts", repository);
    const getAll = findObjectMethod(repositorySource, "getAll");
    const getAllIdentifiers: string[] = [];
    let arrayFallback = false;
    let throwCount = 0;
    const visitGetAll = (node: ts.Node) => {
      if (ts.isIdentifier(node)) getAllIdentifiers.push(node.text);
      if (
        ts.isReturnStatement(node) &&
        node.expression !== undefined &&
        ts.isArrayLiteralExpression(node.expression)
      ) {
        arrayFallback = true;
      }
      if (ts.isThrowStatement(node)) throwCount += 1;
      ts.forEachChild(node, visitGetAll);
    };
    visitGetAll(getAll);
    expect(getAllIdentifiers).not.toContain("isSupabase");
    expect(arrayFallback).toBe(false);
    expect(throwCount).toBeGreaterThan(0);
  });

  it("makes repository getAll reject every failure and resolve empty only on explicit success", async () => {
    const repositoryRead = vi.fn();
    vi.resetModules();
    vi.doMock("@/lib/offline/ordersListClient", () => ({
      fetchOrdersList: repositoryRead,
    }));

    try {
      const { ordersRepository } = await import("@/lib/repositories/ordersRepository");
      for (const error of ["UNAUTHORIZED", "FORBIDDEN", "DB_ERROR"] as const) {
        repositoryRead.mockResolvedValueOnce({
          ok: false,
          error,
          message: "neutral",
        });
        await expect(ordersRepository.getAll()).rejects.toThrow(error);
      }

      repositoryRead.mockRejectedValueOnce(new Error("transport rejected"));
      await expect(ordersRepository.getAll()).rejects.toThrow("transport rejected");

      repositoryRead.mockResolvedValueOnce({ ok: true, data: [] });
      await expect(ordersRepository.getAll()).resolves.toEqual([]);
    } finally {
      vi.doUnmock("@/lib/offline/ordersListClient");
      vi.resetModules();
    }
  });

  it("keeps the legacy classifier fail-closed without any data port", () => {
    const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
    const projectRoot = path.resolve(srcRoot, "..");
    const scriptPath = path.join(projectRoot, "scripts/fetch_and_classify_orders.ts");
    const expectedMessage =
      "NOT_AVAILABLE: Auftragsklassifizierung benötigt einen autorisierten tenantgebundenen Read-Vertrag.";
    const expectedSource = `process.stderr.write(
  "${expectedMessage}\\n",
);
process.exitCode = 1;
`;

    const source = readFileSync(scriptPath, "utf8").replace(/\r\n/g, "\n");
    expect(source).toBe(expectedSource);

    const execution = spawnSync(
      process.execPath,
      [scriptPath],
      { cwd: projectRoot, encoding: "utf8" },
    );
    expect(execution.error).toBeUndefined();
    expect(execution.status).toBe(1);
    expect(execution.stdout).toBe("");
    expect(execution.stderr).toBe(`${expectedMessage}\n`);
  });
});
