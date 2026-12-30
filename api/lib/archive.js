const { randomUUID } = require("node:crypto");
const { scheduleFields } = require("./task-schedule");
const { CHUNK_SIZE, UPLOAD_CHUNK_SIZE, requestGate } = require("./archive-limits");
const { receiveChunk, finishUpload } = require("./archive-upload");

const MAX_SIZE = 250 * 1024 * 1024;
const MAX_PREVIEW = 1024 * 1024;
const TYPES = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  heic: "image/heic", heif: "image/heif", cr2: "application/octet-stream",
  cr3: "application/octet-stream", nef: "application/octet-stream", arw: "application/octet-stream",
  dng: "application/octet-stream", raf: "application/octet-stream", orf: "application/octet-stream",
  rw2: "application/octet-stream"
};
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

function text(value, max) {
  if (typeof value !== "string" || value.length > max || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value)) {
    fail(400, "Ugyldig tekst eller for lang verdi.");
  }
  return value.trim();
}
function placeName(value) {
  const place = text(value, 120);
  if (/[\u0000-\u001f\u007f]/.test(value)) fail(400, "Stedsnavnet må være på én linje.");
  return place;
}
function metadata(body) {
  const date = text(body.date, 10);
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date)) fail(400, "Ugyldig dato.");
  if (typeof body.favorite !== "boolean" || typeof body.bookCandidate !== "boolean") fail(400, "Ugyldig utvalg.");
  return { date, place: placeName(body.place), caption: text(body.caption, 2000),
    photographer: text(body.photographer, 120), favorite: body.favorite, bookCandidate: body.bookCandidate };
}
function authorize(req) {
  let principal;
  try {
    const encoded = req.headers?.["x-ms-client-principal"];
    if (!encoded || encoded.length > 16000) fail(401, "Logg inn først.");
    principal = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  } catch { fail(401, "Logg inn først."); }
  if (typeof principal.userId !== "string" || !principal.userId || principal.userId.length > 256 ||
      !Array.isArray(principal.userRoles) || !principal.userRoles.includes("family")) {
    fail(403, "Arkivet er bare for invitert familie.");
  }
  if (req.headers["sec-fetch-site"] && !["same-origin", "none"].includes(req.headers["sec-fetch-site"])) fail(403, "Ugyldig forespørsel.");
  if (req.method !== "GET") {
    const binary = req.method === "POST" && req.params?.action === "upload";
    // Non-simple headers prevent cross-site forms, including binary uploads.
    if (req.headers["x-archive-request"] !== "1" ||
        !(binary ? /^application\/octet-stream(?:;|$)/i : /^application\/json(?:;|$)/i)
          .test(req.headers["content-type"] || "")) fail(403, "Ugyldig forespørsel.");
  }
  return principal;
}
function publicEntry(row) {
  return {
    id: row.rowKey, filename: row.filename, size: row.size, contentType: row.contentType,
    date: row.date, place: row.place, caption: row.caption, photographer: row.photographer,
    favorite: row.favorite, bookCandidate: row.bookCandidate, parentId: row.parentId || "",
    mediaKind: row.mediaKind || "photo", createdAt: row.createdAt, etag: row.etag, hasPreview: Boolean(row.preview)
  };
}
const CATEGORIES = ["Frø", "Planter", "Vekstlys", "Verktøy", "Jord og gjødsel", "Vanning", "Annet"];
function workspaceFields(body, kind, previous = {}, now = new Date()) {
  if (kind === "prompt") body = { place: "Annet", notes: "", photoIds: [], model: "", style: "",
    version: "", chapter: "", referenceNotes: "", batch: "", promptStatus: "Idé", ...body };
  const name = text(body.name, 160);
  const place = placeName(body.place);
  if (!name || !place) fail(400, "Navn og sted må fylles ut.");
  const fields = { name, place, notes: text(body.notes, 2000) };
  if (!Array.isArray(body.photoIds) || body.photoIds.length > 12 ||
      new Set(body.photoIds).size !== body.photoIds.length || body.photoIds.some((id) => !ID.test(id))) {
    fail(400, "Velg høyst 12 forskjellige arkivbilder.");
  }
  fields.photoIds = JSON.stringify(body.photoIds);
  if (kind === "task") {
    if (!["Denne uka", "Januar", "Senere", ""].includes(body.period) || typeof body.completed !== "boolean") fail(400, "Ugyldig oppgave.");
    const dueDate = text(body.dueDate, 10);
    if (dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
        new Date(`${dueDate}T12:00:00Z`).toISOString().slice(0, 10) !== dueDate)) fail(400, "Ugyldig dato.");
    if (!Number.isInteger(body.phase) || body.phase < 1 || body.phase > 6 ||
        !Array.isArray(body.dependsOn) || body.dependsOn.length > 12 ||
        new Set(body.dependsOn).size !== body.dependsOn.length || body.dependsOn.some((id) => !ID.test(id))) fail(400, "Ugyldig fase eller avhengighet.");
    Object.assign(fields, { dueDate, period: body.period, completed: body.completed,
      phase: body.phase, dependsOn: JSON.stringify(body.dependsOn), ...scheduleFields(body, previous, now) });
  } else if (kind === "inventory") {
    if (!CATEGORIES.includes(body.category)) fail(400, "Ugyldig kategori.");
    const quantity = text(body.quantity, 30);
    if (quantity && (!/^\d+(?:[.,]\d+)?$/.test(quantity) || Number(quantity.replace(",", ".")) > 1000000)) fail(400, "Mengde må være et positivt tall eller tom.");
    Object.assign(fields, { category: body.category, quantity, unit: text(body.unit, 40) });
  } else if (kind === "harvest") {
    const date = text(body.date, 10);
    const time = Date.parse(`${date}T12:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(time) ||
        new Date(time).toISOString().slice(0, 10) !== date) fail(400, "Oppgi en gyldig høstedato.");
    const harvestedBy = text(body.harvestedBy, 120);
    if (!harvestedBy || /[\r\n]/.test(harvestedBy)) fail(400, "Oppgi hvem som høstet.");
    const weight = body.weight ?? null;
    const count = body.count ?? null;
    const weightUnit = body.weightUnit ?? "kg";
    if (!["g", "kg"].includes(weightUnit) || (weight !== null &&
        (typeof weight !== "number" || !Number.isFinite(weight) || weight <= 0 ||
        !Number.isFinite(weight * (weightUnit === "kg" ? 1000 : 1))))) fail(400, "Vekt må være et positivt tall i gram eller kilo.");
    if (count !== null && (!Number.isSafeInteger(count) || count <= 0)) fail(400, "Antall må være et positivt heltall.");
    if (weight === null && count === null) fail(400, "Oppgi vekt, antall eller begge deler.");
    Object.assign(fields, { date, harvestedBy, weight: weight ?? "", weightUnit, count: count ?? "" });
  } else {
    text(body.prompt, 6000);
    if (!body.prompt.trim()) fail(400, "Skriv en prompt.");
    if (body.outputId && !ID.test(body.outputId)) fail(400, "Ugyldig illustrasjon.");
    if (!["Idé", "Klar til illustrering", "Illustrert", "Valgt til boken"].includes(body.promptStatus)) fail(400, "Ugyldig promptstatus.");
    Object.assign(fields, { prompt: body.prompt, model: text(body.model, 160), style: text(body.style, 160),
      version: text(body.version, 80), chapter: text(body.chapter, 160),
      referenceNotes: text(body.referenceNotes, 2000), outputId: body.outputId || "",
      batch: text(body.batch, 120), promptStatus: body.promptStatus });
  }
  return fields;
}
function publicWorkspace(row) {
  const { partitionKey, rowKey, timestamp, ...fields } = row;
  return { ...fields, id: rowKey, photoIds: JSON.parse(row.photoIds),
    ...(partitionKey === "harvest" ? { weight: row.weight === "" ? null : row.weight ?? null,
      count: row.count === "" ? null : row.count ?? null } : {}),
    ...(row.dependsOn ? { dependsOn: JSON.parse(row.dependsOn) } : {}) };
}
async function validateDependencies(store, id, fields) {
  const tasks = [];
  let cursor = "";
  do {
    const page = await store.list(cursor, "task");
    tasks.push(...page.items);
    if (tasks.length > 1000 || (tasks.length === 1000 && !tasks.some(task => task.rowKey === id))) {
      fail(429, "Planen har nådd grensen på 1000 oppgaver. Kontakt administrator.");
    }
    cursor = page.cursor;
  } while (cursor);
  const graph = new Map(tasks.map((task) => [task.rowKey, JSON.parse(task.dependsOn)]));
  const dependencies = JSON.parse(fields.dependsOn);
  if (dependencies.some((dep) => dep === id || !graph.has(dep))) fail(400, "Avhengigheter må være andre eksisterende oppgaver.");
  graph.set(id, dependencies);
  const active = new Set();
  const done = new Set();
  function visit(key) {
    if (active.has(key)) fail(400, "Oppgavene kan ikke være avhengige av hverandre i en sirkel.");
    if (done.has(key)) return;
    active.add(key);
    for (const dep of graph.get(key) || []) visit(dep);
    active.delete(key);
    done.add(key);
  }
  visit(id);
}
function createHandler(store, clock = () => new Date()) {
  const admit = requestGate(store, clock);
  return async (req) => {
    const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
    try {
      const principal = authorize(req);
      const action = req.params?.action || "";
      const id = req.params?.id;
      if (id && !ID.test(id)) fail(400, "Ugyldig bilde-ID.");
      const uploading = req.method === "POST" && action === "upload" && id;
      const body = uploading ? {} : req.body || {};
      if (JSON.stringify(body).length > 12000) fail(413, "Forespørselen er for stor.");
      const bytes = uploading && (Buffer.isBuffer(req.bufferBody) ? req.bufferBody : req.body);
      if (uploading && (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > UPLOAD_CHUNK_SIZE)) fail(413, "Opplastingsdelen er for stor eller ikke binær.");
      await admit(principal.userId);
      if (uploading) {
        const offset = /^\d+$/.test(req.query?.offset || "") ? Number(req.query.offset) : NaN;
        const result = await receiveChunk(store, id, principal.userId, req.query?.kind, offset, bytes, clock());
        return { status: 200, headers, body: result };
      }
      if (["task", "inventory", "prompt", "harvest"].includes(action)) {
        if (req.method === "DELETE" && ["prompt", "harvest"].includes(action) && id) {
          if (typeof body.etag !== "string" || body.etag.length > 200) fail(400, "Versjon mangler.");
          await store.get(id, action);
          await store.remove(id, action, body.etag);
          return { status: 200, headers, body: { deleted: id } };
        }
        if (req.method === "GET" && !id) {
          const cursor = req.query?.cursor || "";
          if (cursor.length > 2000) fail(400, "Ugyldig side.");
          const page = await store.list(cursor, action);
          return { status: 200, headers, body: { items: page.items.map(publicWorkspace), cursor: page.cursor } };
        }
        if ((req.method === "POST" && !id) || (req.method === "PATCH" && id)) {
          const previous = action === "task" && id ? await store.get(id, action) : {};
          const fields = workspaceFields(body, action, previous, clock());
          for (const photoId of JSON.parse(fields.photoIds)) {
            if ((await store.get(photoId)).status !== "ready") fail(400, "Bare ferdige arkivbilder kan knyttes til en oppføring.");
          }
          if (action === "prompt" && fields.outputId) {
            const output = await store.get(fields.outputId);
            if (output.status !== "ready" || output.mediaKind !== "illustration") fail(400, "Utdata må være en arkivert AI-illustrasjon.");
          }
          const save = async () => {
            const now = clock().toISOString();
            const newId = id || randomUUID();
            await store.consume({ recordWrites: 1, ...(!id ? { [`${action}Records`]: 1 } : {}) }, clock());
            if (action === "task") await validateDependencies(store, newId, fields);
            let row;
            if (id) {
              row = await store.get(id, action);
              if (typeof body.etag !== "string" || body.etag.length > 200) fail(400, "Versjon mangler.");
              row = await store.replace({ ...row, ...fields, updatedAt: now, updatedBy: text(principal.userDetails || principal.userId, 240) }, body.etag);
            } else {
              row = { partitionKey: action, rowKey: newId, ...fields, createdAt: now, updatedAt: now,
                updatedBy: text(principal.userDetails || principal.userId, 240) };
              await store.create(row);
              row = await store.get(row.rowKey, action);
            }
            return row;
          };
          const row = action === "task" ? await store.withTaskLock(save) : await save();
          return { status: id ? 200 : 201, headers, body: publicWorkspace(row) };
        }
        fail(404, "Ukjent endepunkt.");
      }
      if (req.method === "GET" && !action) {
        const cursor = req.query?.cursor || "";
        if (cursor.length > 2000) fail(400, "Ugyldig side.");
        const page = await store.list(cursor);
        const items = page.items.map((row) => ({
          ...publicEntry(row), previewUrl: row.preview ? `/api/archive/preview/${row.rowKey}` : ""
        }));
        return { status: 200, headers, body: { items, cursor: page.cursor } };
      }
      if (req.method === "POST" && action === "prepare" && !id) {
        const filename = text(body.filename, 240);
        if (!filename || /[\\/:]/.test(filename)) fail(400, "Ugyldig filnavn.");
        const extension = filename.split(".").at(-1).toLowerCase();
        if (!TYPES[extension] || TYPES[extension] !== body.contentType) fail(400, "Filformatet støttes ikke.");
        if (!Number.isSafeInteger(body.size) || body.size < 1 || body.size > MAX_SIZE) fail(400, "Maksimal filstørrelse er 250 MiB.");
        if (typeof body.hasPreview !== "boolean" || !["photo", "illustration"].includes(body.mediaKind)) fail(400, "Ugyldig forhåndsvisning eller bildetype.");
        const previewSize = body.previewSize ?? 0;
        if (!Number.isSafeInteger(previewSize) || previewSize < 0 || previewSize > MAX_PREVIEW ||
            Boolean(previewSize) !== body.hasPreview) fail(400, "Oppgi riktig størrelse på forhåndsvisningen.");
        let parentId = "";
        if (body.parentId) {
          if (!ID.test(body.parentId)) fail(400, "Ugyldig original.");
          const parent = await store.get(body.parentId);
          if (parent.status !== "ready" || parent.parentId || parent.mediaKind !== body.mediaKind) fail(400, "Velg en ferdig original av samme bildetype, ikke en redigert versjon.");
          parentId = parent.rowKey;
        }
        const newId = randomUUID();
        const row = { partitionKey: "shared", rowKey: newId, status: "pending",
          filename, size: body.size, contentType: TYPES[extension], mediaKind: body.mediaKind, ...metadata(body),
          parentId, createdAt: clock().toISOString(), uploader: principal.userId,
          uploadProtocol: 2, previewSize, originalBlocks: "[]", previewBlocks: "[]",
          original: `originals/${newId}.${extension}`,
          staging: `staging/${newId}.${extension}`,
          preview: body.hasPreview ? `previews/${newId}.jpg` : "",
          previewStaging: body.hasPreview ? `staging/${newId}-preview.jpg` : "" };
        await store.consume({ uploadBytes: row.size + previewSize, uploadFiles: 1 }, clock());
        await store.create(row);
        await store.createUpload(row);
        return { status: 201, headers, body: {
          id: newId, uploadUrl: `/api/archive/upload/${newId}?kind=original`,
          previewUploadUrl: row.preview ? `/api/archive/upload/${newId}?kind=preview` : "",
          chunkSize: UPLOAD_CHUNK_SIZE, expiresMinutes: 1440
        } };
      }
      if (req.method === "POST" && action === "complete" && id) {
        const row = await finishUpload(store, id, principal.userId, clock());
        return { status: 200, headers, body: publicEntry(row) };
      }
      if (req.method === "PATCH" && !action && id) fail(404, "Ukjent endepunkt.");
      if (req.method === "PATCH" && action === "photo" && id) {
        const row = await store.get(id);
        if (row.status !== "ready") fail(409, "Bildet er ikke ferdig opplastet.");
        if (typeof body.etag !== "string" || body.etag.length > 200) fail(400, "Versjon mangler. Oppdater galleriet.");
        const saved = await store.replace({ ...row, ...metadata(body) }, body.etag);
        return { status: 200, headers, body: publicEntry(saved) };
      }
      if (req.method === "GET" && action === "download" && id) {
        if (req.headers["x-archive-request"] !== "1") fail(403, "Ugyldig forespørsel.");
        const row = await store.get(id);
        if (row.status !== "ready") fail(404, "Bildet finnes ikke i arkivet.");
        await store.consume({ readBytes: row.size, downloadFiles: 1 }, clock());
        return { status: 200, headers, body: await store.startDownload(row, principal.userId, clock()) };
      }
      if (req.method === "GET" && action === "preview" && id) {
        const row = await store.get(id);
        if (row.status !== "ready" || !row.preview) fail(404, "Forhåndsvisningen finnes ikke.");
        const size = row.previewSize || (await store.properties(row.preview)).size;
        if (!Number.isSafeInteger(size) || size < 1 || size > MAX_PREVIEW) fail(404, "Ugyldig forhåndsvisning.");
        await store.consume({ readBytes: size }, clock());
        const bytes = await store.readBytes(row.preview, 0, size);
        return { status: 200, isRaw: true, headers: { "Content-Type": "image/jpeg",
          "Content-Length": String(bytes.length), "Cache-Control": "private, max-age=300",
          "Vary": "Cookie", "X-Content-Type-Options": "nosniff" }, body: bytes };
      }
      if (req.method === "GET" && ["transfer", "content"].includes(action) && id) {
        if (req.headers["x-archive-request"] !== "1") fail(403, "Ugyldig forespørsel.");
        if (action === "transfer") {
          const row = await store.transfer(id, principal.userId, clock());
          return { status: 200, headers, body: { filename: row.filename, size: row.size, chunkSize: CHUNK_SIZE } };
        }
        const offset = /^\d+$/.test(req.query?.offset || "") ? Number(req.query.offset) : NaN;
        const { row, length } = await store.reserveRead(id, principal.userId, offset, clock());
        const bytes = await store.readBytes(row.original, offset, length);
        return { status: 200, isRaw: true, headers: { "Content-Type": "application/octet-stream",
          "Content-Length": String(bytes.length), "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff" }, body: bytes };
      }
      fail(404, "Ukjent endepunkt.");
    } catch (error) {
      const code = error.statusCode || error.status;
      const status = [400, 401, 403, 404, 409, 410, 412, 413, 429].includes(code) ? (code === 412 ? 409 : code) : 503;
      if (status === 429) headers["Retry-After"] = String(error.retryAfter || 60);
      const message = code === 412 ? "En annen har endret oppføringen. Oppdater familierommet før du lagrer igjen."
        : error.status ? error.message : status === 404 ? "Filen eller bildet finnes ikke. Fullfør opplastingen først."
          : status === 409 ? "Oppføringen endres akkurat nå. Oppdater og prøv igjen."
          : "Arkivet er midlertidig utilgjengelig. Ingen nye bilder er bekreftet lagret; prøv igjen.";
      return { status, headers, body: { error: message } };
    }
  };
}
module.exports = { createHandler, authorize, MAX_SIZE, TYPES };
