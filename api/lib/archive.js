const { randomUUID } = require("node:crypto");
const { scheduleFields } = require("./task-schedule");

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
  if (!principal.userId || !Array.isArray(principal.userRoles) || !principal.userRoles.includes("family")) {
    fail(403, "Arkivet er bare for invitert familie.");
  }
  if (req.method !== "GET") {
    // A non-simple header plus JSON requires a same-origin browser request, not a cross-site form.
    if (req.headers["x-archive-request"] !== "1" ||
        !/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")) fail(403, "Ugyldig forespørsel.");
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
  return async (req) => {
    const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
    try {
      const principal = authorize(req);
      const action = req.params?.action || "";
      const id = req.params?.id;
      if (id && !ID.test(id)) fail(400, "Ugyldig bilde-ID.");
      const body = req.body || {};
      if (JSON.stringify(body).length > 12000) fail(413, "Forespørselen er for stor.");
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
        const items = await Promise.all(page.items.map(async (row) => ({
          ...publicEntry(row), previewUrl: row.preview ? await store.readUrl(row.preview, "", true) : ""
        })));
        return { status: 200, headers, body: { items, cursor: page.cursor } };
      }
      if (req.method === "POST" && action === "prepare" && !id) {
        const filename = text(body.filename, 240);
        if (!filename || /[\\/:]/.test(filename)) fail(400, "Ugyldig filnavn.");
        const extension = filename.split(".").at(-1).toLowerCase();
        if (!TYPES[extension] || TYPES[extension] !== body.contentType) fail(400, "Filformatet støttes ikke.");
        if (!Number.isSafeInteger(body.size) || body.size < 1 || body.size > MAX_SIZE) fail(400, "Maksimal filstørrelse er 250 MiB.");
        if (typeof body.hasPreview !== "boolean" || !["photo", "illustration"].includes(body.mediaKind)) fail(400, "Ugyldig forhåndsvisning eller bildetype.");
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
          original: `originals/${newId}.${extension}`,
          staging: `staging/${newId}.${extension}`,
          preview: body.hasPreview ? `previews/${newId}.jpg` : "",
          previewStaging: body.hasPreview ? `staging/${newId}-preview.jpg` : "" };
        await store.create(row);
        return { status: 201, headers, body: {
          id: newId, uploadUrl: await store.writeUrl(row.staging),
          previewUploadUrl: row.preview ? await store.writeUrl(row.previewStaging) : "",
          expiresMinutes: 30
        } };
      }
      if (req.method === "POST" && action === "complete" && id) {
        let row = await store.get(id);
        if (row.status === "ready") return { status: 200, headers, body: publicEntry(row) };
        if (row.uploader !== principal.userId) fail(403, "Bare opplasteren kan fullføre denne opplastingen.");
        if (clock() - new Date(row.createdAt) > 24 * 60 * 60 * 1000) fail(410, "Opplastingen er utløpt. Last opp på nytt.");
        const original = await store.properties(row.staging);
        if (original.size !== row.size || original.contentType !== row.contentType) fail(400, "Opplastingen er ufullstendig eller filtypen avviker.");
        if (row.preview) {
          const preview = await store.properties(row.previewStaging);
          if (preview.size < 1 || preview.size > MAX_PREVIEW || preview.contentType !== "image/jpeg") fail(400, "Ugyldig forhåndsvisning.");
          await store.copy(row.previewStaging, row.preview, preview.etag, "image/jpeg");
        }
        // Only staging gets write SAS. Final copies can never be overwritten by that SAS.
        await store.copy(row.staging, row.original, original.etag, row.contentType);
        row = await store.replace({ ...row, status: "ready" }, row.etag);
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
        const row = await store.get(id);
        if (row.status !== "ready") fail(404, "Bildet finnes ikke i arkivet.");
        return { status: 200, headers, body: { url: await store.readUrl(row.original, row.filename, false) } };
      }
      fail(404, "Ukjent endepunkt.");
    } catch (error) {
      const code = error.statusCode || error.status;
      const status = [400, 401, 403, 404, 409, 410, 412, 413].includes(code) ? (code === 412 ? 409 : code) : 503;
      const message = code === 412 ? "En annen har endret oppføringen. Oppdater familierommet før du lagrer igjen."
        : error.status ? error.message : status === 404 ? "Filen eller bildet finnes ikke. Fullfør opplastingen først."
          : status === 409 ? "Oppføringen endres akkurat nå. Oppdater og prøv igjen."
          : "Arkivet er midlertidig utilgjengelig. Ingen nye bilder er bekreftet lagret; prøv igjen.";
      return { status, headers, body: { error: message } };
    }
  };
}
module.exports = { createHandler, MAX_SIZE, TYPES };
