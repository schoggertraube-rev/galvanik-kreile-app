importScripts('/kreile-offline-queue.js');

const STATIC_CACHE_NAME = "kreile-static-assets-v1";
const STATIC_ASSETS = [
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", () => {
  self.clients.claim();
});

const pendingMailSends = new Map();
self.addEventListener('message', event => {
  const input = event.data;
  if (event.origin !== self.location.origin || !input || input.type !== 'kreile-flush-pending-mail'
    || typeof input.scope !== 'string' || !/^[a-f0-9]{64}$/.test(input.scope) || !Array.isArray(input.keys)) return;
  const keys = new Set(input.keys.filter(id => typeof id === 'string'
    && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id)));
  event.waitUntil(flushClosingMail(input.scope, keys));
});

async function flushClosingMail(scope, keys) {
  for (const id of keys) {
    const pendingKey = scope + ':' + id;
    if (!pendingMailSends.has(pendingKey)) {
      const send = sendClosingMail(scope, id).catch(() => {
        console.error('[OFFLINE_MAIL_WORKER_UNAVAILABLE]');
      }).finally(() => pendingMailSends.delete(pendingKey));
      pendingMailSends.set(pendingKey, send);
    }
    await pendingMailSends.get(pendingKey);
  }
}

async function sendClosingMail(scope, id) {
  const queue = globalThis.KreileOfflineQueue;
  const database = await queue.openExisting(scope);
  const original = await queue.claimOrWithdraw(database, id, 'claim', true, queue.isMailOriginal);
  if (!original) return;
  const response = await queue.requestReplay(scope, original, true);
  if (!response.ok) return;
  const result = await response.json();
  if (queue.isMailAcknowledgement(scope, original, result)) {
    await queue.acknowledgeMail(await queue.openExisting(scope), original);
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if(request.headers.has("authorization")||request.headers.has("rsc")||request.headers.has("next-router-state-tree"))return;
  // PL12.11.00:11: offline navigation reuses only the existing qualified HTML.
  // HTTP denials never use a cached page, and this marker never grants server rights.
  if(request.mode==="navigate"&&url.search===""&&!/^\/(?:api|auth|start|login)(?:\/|$)/.test(url.pathname)){
    event.respondWith(fetch(request).catch(async error=>{
      const cached=await readPrivateNavigation(request);if(cached)return cached;throw error;
    }));
    return;
  }
  // Only build-addressed public assets; never pages, RSC, auth, APIs or uploaded originals.
  const buildAsset = /^\/_next\/static\/.+\.(?:js|css|woff2?|ttf|otf|png|svg|webp)$/.test(url.pathname);
  if ((!STATIC_ASSETS.includes(url.pathname) && !buildAsset) || url.search !== "" || request.headers.has("authorization")) return;

  event.respondWith((async () => {
    let cached;
    try { cached = await caches.match(request, {cacheName: STATIC_CACHE_NAME}); }
    catch { /* Network remains usable when local cache is unavailable. */ }
    // Next verwendet im Entwicklungsbetrieb dieselben Chunk-URLs für wechselnden Code.
    // Auch alte Cache-Einträge müssen die Freigabe für unveränderliche Dateien tragen.
    if (cached && (!buildAsset || isImmutableBuildResponse(cached))) return cached;
    const response = await fetch(request);
    const contentType = response.headers.get("content-type") || "";
    const publicAssetType = /^(?:text\/css|(?:text|application)\/javascript|application\/(?:x-font|font)|font\/|image\/)/i.test(contentType);
    if (response.ok && !response.redirected && (!buildAsset || isImmutableBuildResponse(response)) && (publicAssetType || STATIC_ASSETS.includes(url.pathname) && /application\/(?:manifest\+json|json)/i.test(contentType))) {
      const copy = response.clone();
      event.waitUntil(caches.open(STATIC_CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {}));
    }
    return response;
  })());
});

function isImmutableBuildResponse(response) {
  const directives = (response.headers.get("cache-control") || "").toLowerCase().split(",").map(value => value.trim());
  return directives.includes("immutable") && !directives.some(value => /^(?:no-store|no-cache|private)(?:=|$)|^max-age\s*=\s*"?0"?$/.test(value));
}

// Native worker projection of the existing QueueV2 shellMetadata. It never
// creates a database, changes metadata, grants authentication or touches originals.
async function privateLoginMarker() {
  if (!self.cookieStore) return null;
  const cookies = await self.cookieStore.getAll();
  const values = cookies.filter(({ name }) => name === "kreile_offline_cache_scope");
  if (values.length !== 1 || !/^[a-f0-9]{64}$/.test(values[0].value)) return null;
  const login = values[0].value;
  return cookies.some(({ name }) => name === "kreile_offline_pause_" + login) ? false : login;
}
async function existingShell(scope, login) {
  if (!indexedDB.databases) return null;
  const { databasePrefix, databaseVersion } = globalThis.KreileOfflineQueue;
  const name = databasePrefix + scope;
  if (!(await indexedDB.databases()).some(db => db.name === name && db.version === databaseVersion)) return null;
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name, databaseVersion);
    open.onupgradeneeded = () => { open.transaction.abort(); };
    open.onerror = () => reject(Error("OFFLINE_WORKER_METADATA_UNAVAILABLE"));
    open.onblocked = () => reject(Error("OFFLINE_WORKER_METADATA_BLOCKED"));
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => db.close();
      if (!db.objectStoreNames.contains("shellMetadata")) { db.close(); resolve(null); return; }
      const tx = db.transaction("shellMetadata", "readonly"), read = tx.objectStore("shellMetadata").get("login:" + login);
      tx.onabort = () => { db.close(); reject(Error("OFFLINE_WORKER_METADATA_ABORTED")); };
      tx.oncomplete = () => {
        db.close(); const row = read.result;
        const idleAllowed = globalThis.KreileOfflineQueue.remainingIdleClock(row?.idleDeadline) !== null;
        resolve(row && typeof row === "object" && Object.keys(row).length === 4 && idleAllowed && row.scope === login && Number.isSafeInteger(row.cacheGeneration) && row.cacheGeneration > 0 && row.cacheGeneration < Number.MAX_SAFE_INTEGER && typeof row.updatedAt === "string" && Number.isFinite(Date.parse(row.updatedAt)) ? row : null);
      };
    };
  });
}
async function readPrivateNavigation(request) {
  try {
    const login = await privateLoginMarker(), names = await caches.keys();
    const pattern = /^kreile-private-([a-f0-9]{64})-([a-f0-9]{64})-([1-9][0-9]*)$/;
    if (login === false) return null;
    if (login === null) {
      for (const name of names) if (pattern.test(name)) await caches.delete(name);
      return null;
    }
    const eligible = [];
    for (const name of names) {
      const parts = pattern.exec(name);
      if (!parts || parts[2] !== login) continue;
      const metadata = await existingShell(parts[1], login);
      if (metadata && metadata.cacheGeneration === Number(parts[3])) eligible.push({name, scope: parts[1], generation: metadata.cacheGeneration});
    }
    if (eligible.length !== 1 || await privateLoginMarker() !== login) return null;
    const selected = eligible[0], response = await caches.match(request, {cacheName: selected.name});
    if (!response || !response.ok || response.redirected || !/^text\/html(?:;|$)/i.test(response.headers.get("content-type") || "")) return null;
    const html=await response.clone().text(),root=/<html\b[^>]*>/i.exec(html)?.[0];
    if(!root||!root.includes('data-auth-status="authenticated"')||!root.includes('data-offline-24h="enabled"')||!root.includes('data-offline-scope="'+selected.scope+'"')||!root.includes('data-offline-login-scope="'+login+'"'))return null;
    const current = await existingShell(selected.scope, login);
    if (await privateLoginMarker() !== login || !current || current.cacheGeneration !== selected.generation
      || globalThis.KreileOfflineQueue.remainingIdleClock(current.idleDeadline) === null) return null;
    return response;
  } catch { console.error("[OFFLINE_WORKER_PRIVATE_READ_BLOCKED]"); return null; }
}
