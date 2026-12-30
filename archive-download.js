import { CHUNK_SIZE, MAX_FILE_SIZE } from "./photo-upload.js";

async function read(url, fetcher, signal) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let response;
    try {
      response = await fetcher(url, { credentials: "same-origin", signal,
        headers: { "X-Archive-Request": "1" }, cache: "no-store" });
    } catch (error) {
      if (attempt === 2 || signal?.aborted) throw error;
      await new Promise(resolve => setTimeout(resolve, 750 * (attempt + 1)));
      continue;
    }
    if (response.ok) return response;
    const message = (await response.json().catch(() => ({}))).error || "Nedlastingen mislyktes.";
    const delay = response.status === 429 ? Number(response.headers.get("Retry-After") || 60) * 1000 : 750;
    if (attempt === 2 || delay > 60000 || ![408, 429, 500, 502, 503, 504].includes(response.status)) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}
export async function createDownloadResponse(id, fetcher = fetch, signal) {
  const transfer = new AbortController();
  const transferSignal = signal ? AbortSignal.any([signal, transfer.signal]) : transfer.signal;
  const metadata = await read(`/api/archive/transfer/${id}`, fetcher, transferSignal);
  const { filename, size, chunkSize } = await metadata.json();
  if (typeof filename !== "string" || filename.length > 240 || !Number.isSafeInteger(size) ||
      size < 1 || size > MAX_FILE_SIZE || chunkSize !== CHUNK_SIZE) throw new Error("Ugyldig nedlasting.");
  let offset = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const response = await read(`/api/archive/content/${id}?offset=${offset}`, fetcher, transferSignal);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length !== Math.min(CHUNK_SIZE, size - offset)) throw new Error("Nedlastingen er ufullstendig.");
        offset += bytes.length;
        controller.enqueue(bytes);
        if (offset === size) controller.close();
      } catch (error) { controller.error(error); }
    },
    cancel(reason) { transfer.abort(reason); }
  }, { highWaterMark: 0 });
  return new Response(stream, { headers: { "Content-Type": "application/octet-stream",
    "Content-Length": String(size), "Cache-Control": "private, no-store",
    "Content-Disposition": `attachment; filename="photo"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "X-Content-Type-Options": "nosniff" } });
}
export async function downloadOriginal(data) {
  const url = new URL(data.url, location.href);
  if (url.origin !== location.origin || !/^\/archive-file\/[0-9a-f-]{36}$/.test(url.pathname) || url.search || url.hash) throw new Error("Ugyldig nedlastingsadresse.");
  if ("serviceWorker" in navigator) {
    await navigator.serviceWorker.register("./archive-download.js", { type: "module", scope: "./" });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { navigator.serviceWorker.removeEventListener("controllerchange", changed); reject(new Error("Nedlastingstjenesten startet ikke. Oppdater siden.")); }, 10000);
      function changed() { clearTimeout(timer); resolve(); }
      navigator.serviceWorker.addEventListener("controllerchange", changed, { once: true });
    });
  } else {
    const response = await createDownloadResponse(url.pathname.split("/").at(-1));
    const blobUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = data.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    return;
  }
  const link = document.createElement("a");
  link.href = url.href;
  link.click();
}
if (globalThis.ServiceWorkerGlobalScope && self instanceof ServiceWorkerGlobalScope) {
  self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
  self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
  self.addEventListener("fetch", event => {
    const url = new URL(event.request.url);
    const match = /^\/archive-file\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (url.origin !== self.location.origin || !match || event.request.method !== "GET") return;
    const site = event.request.headers.get("Sec-Fetch-Site");
    if (site && !["same-origin", "none"].includes(site)) {
      event.respondWith(new Response("Ugyldig forespørsel.", { status: 403 }));
      return;
    }
    // The navigation signal aborts when Chromium hands the response to its download manager.
    event.respondWith(createDownloadResponse(match[1], fetch).catch(error =>
      new Response(error.message, { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } })));
  });
}
