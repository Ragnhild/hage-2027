import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileType, uploadBlocks, MAX_FILE_SIZE } from "../photo-upload.js";

const { createHandler } = createRequire(import.meta.url)("../api/lib/archive.js");
const id1 = "11111111-1111-4111-8111-111111111111";
const id2 = "22222222-2222-4222-8222-222222222222";
const meta = { date: "2027-01-03", place: "Hjemme", caption: "Vekstlys", photographer: "",
  favorite: false, bookCandidate: false };
const photo = { ...meta, filename: "original.CR2", contentType: "application/octet-stream",
  mediaKind: "photo", size: 6, hasPreview: false };
const task = { name: "Kartlegg lyset", place: "Hjemme", notes: "", photoIds: [],
  dueDate: "", period: "Senere", completed: false, phase: 1, dependsOn: [] };
const inventory = { name: "Vekstlys", place: "Hjemme", category: "Vekstlys", notes: "",
  quantity: "", unit: "", photoIds: [] };
const harvest = { name: "Tomat", place: "Drivhus", notes: "", photoIds: [], date: "2027-07-20",
  harvestedBy: "En høster", weight: 1.25, weightUnit: "kg", count: null };
function req(method, action = "", id, body, roles = ["family"], user = "one") {
  return { method, params: { action, id }, query: {}, body, headers: {
    "x-ms-client-principal": Buffer.from(JSON.stringify({ userId: user, userDetails: user, userRoles: roles })).toString("base64"),
    "content-type": "application/json", "x-archive-request": "1" } };
}
class MemoryStore {
  rows = new Map();
  blobs = new Map();
  version = 0;
  locked = false;
  async create(row) {
    const key = `${row.partitionKey}/${row.rowKey}`;
    if (this.rows.has(key)) throw { statusCode: 409 };
    this.rows.set(key, { ...row, etag: String(++this.version) });
  }
  async get(id, partition = "shared") {
    const row = this.rows.get(`${partition}/${id}`);
    if (!row) throw { statusCode: 404 };
    return { ...row };
  }
  async remove(id, partition, etag) {
    const key = `${partition}/${id}`;
    if (this.rows.get(key)?.etag !== etag) throw { statusCode: 412 };
    this.rows.delete(key);
  }
  async replace(row, etag) {
    const key = `${row.partitionKey}/${row.rowKey}`;
    if (this.rows.get(key)?.etag !== etag) throw { statusCode: 412 };
    const saved = { ...row, etag: String(++this.version) };
    this.rows.set(key, saved);
    return { ...saved };
  }
  async list(cursor, partition = "shared") {
    return { items: [...this.rows.values()].filter((row) => row.partitionKey === partition &&
      (partition !== "shared" || row.status === "ready")), cursor: "" };
  }
  async writeUrl(path) { return `https://hage2027archive.blob.core.windows.net/archive/${path}?sp=cw`; }
  async readUrl(path) { return `https://hage2027archive.blob.core.windows.net/archive/${path}?sp=r`; }
  async properties(path) {
    const blob = this.blobs.get(path);
    if (!blob) throw { statusCode: 404 };
    return { size: blob.bytes.length, contentType: blob.contentType, etag: blob.etag };
  }
  async copy(source, target, etag, type) {
    const blob = this.blobs.get(source);
    if (!blob || blob.etag !== etag) throw { statusCode: 412 };
    if (!this.blobs.has(target)) this.blobs.set(target, { bytes: Buffer.from(blob.bytes), contentType: type, etag: "final" });
  }
  async withTaskLock(action) {
    if (this.locked) throw { statusCode: 409 };
    this.locked = true;
    try { return await action(); } finally { this.locked = false; }
  }
}
async function savedPhoto(store, handler, overrides = {}) {
  const prepared = await handler(req("POST", "prepare", undefined, { ...photo, ...overrides }));
  assert.equal(prepared.status, 201);
  const row = await store.get(prepared.body.id);
  store.blobs.set(row.staging, { bytes: Buffer.from([0, 255, 42, 19, 7, 0]), contentType: row.contentType, etag: "upload" });
  if (row.preview) store.blobs.set(row.previewStaging, { bytes: Buffer.from([255, 216, 255]), contentType: "image/jpeg", etag: "preview" });
  const completed = await handler(req("POST", "complete", row.rowKey, {}));
  assert.equal(completed.status, 200);
  return completed.body;
}
test("every sensitive endpoint requires invited family, not just authenticated users", async () => {
  const handler = createHandler(new MemoryStore());
  for (const [method, action, id, body] of [
    ["GET", "", undefined], ["POST", "prepare", undefined, photo], ["POST", "complete", id1, {}],
    ["PATCH", "photo", id1, meta], ["GET", "download", id1], ["GET", "task"], ["POST", "inventory", undefined, inventory],
    ["POST", "prompt", undefined, {}], ["DELETE", "prompt", id1, { etag: "1" }],
    ["GET", "harvest"], ["POST", "harvest", undefined, harvest],
    ["PATCH", "harvest", id1, harvest], ["DELETE", "harvest", id1, { etag: "1" }]
  ]) {
    assert.equal((await handler(req(method, action, id, body, ["authenticated"]))).status, 403);
    const anonymous = req(method, action, id, body);
    delete anonymous.headers["x-ms-client-principal"];
    assert.equal((await handler(anonymous)).status, 401);
  }
  const crossSite = req("POST", "prepare", undefined, photo);
  delete crossSite.headers["x-archive-request"];
  assert.equal((await handler(crossSite)).status, 403);
});
test("prepare validates size, format, metadata and random server paths", async () => {
  const store = new MemoryStore();
  const handler = createHandler(store);
  for (const changes of [
    { filename: "../original.jpg" }, { filename: "x.svg", contentType: "image/svg+xml" },
    { size: 0 }, { size: MAX_FILE_SIZE + 1 }, { contentType: "image/jpeg" },
    { date: "2027-02-30" }, { favorite: "yes" }, { caption: "x".repeat(2001) },
    { parentId: "not-an-id" }, { mediaKind: "made-up" }
  ]) assert.equal((await handler(req("POST", "prepare", undefined, { ...photo, ...changes }))).status, 400);
  const result = await handler(req("POST", "prepare", undefined, photo));
  assert.equal(result.status, 201);
  assert.match(result.body.id, /^[0-9a-f-]{36}$/);
  assert.match(result.body.uploadUrl, /\/staging\/[0-9a-f-]+\.cr2\?sp=cw$/);
  assert.doesNotMatch(result.body.uploadUrl, /originals|original\.CR2/);
});
test("failed and partial uploads never become gallery entries", async () => {
  const store = new MemoryStore();
  const handler = createHandler(store);
  const prepared = await handler(req("POST", "prepare", undefined, photo));
  assert.equal((await handler(req("POST", "complete", prepared.body.id, {}))).status, 404);
  let row = await store.get(prepared.body.id);
  store.blobs.set(row.staging, { bytes: Buffer.from("short"), contentType: row.contentType, etag: "short" });
  assert.equal((await handler(req("POST", "complete", row.rowKey, {}))).status, 400);
  assert.deepEqual((await handler(req("GET"))).body.items, []);
  assert.equal((await handler(req("POST", "complete", row.rowKey, {}, ["family"], "other"))).status, 403);
  assert.equal((await handler(req("GET", "download", row.rowKey))).status, 404);
  row = { ...row, createdAt: "2020-01-01T00:00:00Z" };
  store.rows.set(`shared/${row.rowKey}`, row);
  assert.equal((await handler(req("POST", "complete", row.rowKey, {}))).status, 410);
});
test("original bytes persist, staging cannot overwrite them, shared selections use optimistic concurrency", async () => {
  const store = new MemoryStore();
  const handler = createHandler(store);
  const saved = await savedPhoto(store, handler, { hasPreview: true });
  const row = await store.get(saved.id);
  const original = Buffer.from(store.blobs.get(row.original).bytes);
  store.blobs.get(row.staging).bytes.fill(99);
  assert.equal((await handler(req("POST", "complete", saved.id, {}))).status, 200);
  assert.deepEqual(store.blobs.get(row.original).bytes, original);
  const anotherSession = createHandler(store);
  const list = await anotherSession(req("GET", "", undefined, undefined, ["family"], "two"));
  assert.equal(list.body.items[0].id, saved.id);
  assert.match(list.body.items[0].previewUrl, /previews\/.*sp=r/);
  assert.equal(list.body.items[0].uploadUrl, undefined);
  const selected = await anotherSession(req("PATCH", "photo", saved.id, { ...meta, favorite: true, bookCandidate: true, etag: saved.etag }, ["family"], "two"));
  assert.equal(selected.status, 200);
  assert.equal(selected.body.bookCandidate, true);
  assert.equal((await handler(req("PATCH", "photo", saved.id, { ...meta, etag: saved.etag }))).status, 409);
  assert.match((await handler(req("GET", "download", saved.id))).body.url, /originals\/.*sp=r/);
  const edited = await savedPhoto(store, handler, { parentId: saved.id });
  assert.equal(edited.parentId, saved.id);
  assert.deepEqual(store.blobs.get(row.original).bytes, original);
  assert.equal((await handler(req("POST", "prepare", undefined, { ...photo, parentId: edited.id }))).status, 400);
});
test("tasks and inventory are cloud-shared, explicitly completed and linked to ready photos", async () => {
  const store = new MemoryStore();
  const handler = createHandler(store);
  const image = await savedPhoto(store, handler);
  const created = await handler(req("POST", "task", undefined, { ...task, photoIds: [image.id] }));
  assert.equal(created.status, 201);
  assert.equal(created.body.completed, false);
  const updated = await handler(req("PATCH", "task", created.body.id, { ...task, completed: true, etag: created.body.etag }, ["family"], "two"));
  assert.equal(updated.status, 200);
  assert.equal(updated.body.completed, true);
  assert.equal(updated.body.updatedBy, "two");
  assert.equal((await handler(req("PATCH", "task", created.body.id, { ...task, etag: created.body.etag }))).status, 409);
  const stock = await handler(req("POST", "inventory", undefined, { ...inventory, quantity: "2,5", unit: "kg", photoIds: [image.id] }));
  assert.equal(stock.status, 201);
  assert.equal(stock.body.quantity, "2,5");
  assert.deepEqual(stock.body.photoIds, [image.id]);
  assert.equal((await createHandler(store)(req("GET", "inventory"))).body.items[0].name, inventory.name);
  for (const changes of [{ category: "Fantasi" }, { quantity: "-1" }, { photoIds: [image.id, image.id] }, { place: "" }]) {
    assert.equal((await handler(req("POST", "inventory", undefined, { ...inventory, ...changes }))).status, 400);
  }
  assert.equal((await handler(req("POST", "task", undefined, { ...task, completed: "yes" }))).status, 400);
  assert.equal((await handler(req("POST", "inventory", undefined, { ...inventory, photoIds: [id1] }))).status, 404);
  assert.equal((await handler(req("GET", "task"))).body.items[0].completed, true);
});
test("custom gardens persist across shared tasks, inventory, photos and prompts", async () => {
  const store = new MemoryStore();
  const handler = createHandler(store);
  const place = "Hage C · Drivhus";
  const image = await savedPhoto(store, handler, { place });
  const entries = [
    ["task", { ...task, place: ` ${place} ` }],
    ["inventory", { ...inventory, place }],
    ["prompt", { name: "Blomsterstudie", prompt: "Et botanisk motiv.", place }],
    ["harvest", { ...harvest, place }]
  ];
  for (const [kind, body] of entries) {
    const created = await handler(req("POST", kind, undefined, body));
    assert.equal(created.status, 201);
    assert.equal(created.body.place, place);
    const otherSession = createHandler(store);
    assert.equal((await otherSession(req("GET", kind))).body.items[0].place, place);
    const changed = await otherSession(req("PATCH", kind, created.body.id, {
      ...body, place: "Hage D · Utebed", etag: created.body.etag
    }));
    assert.equal(changed.status, 200);
    assert.equal(changed.body.place, "Hage D · Utebed");
    for (const invalid of ["", " ", null, "x".repeat(121), "Et\nsted", "Et\tsted"]) {
      assert.equal((await handler(req("POST", kind, undefined, { ...body, place: invalid }))).status, 400);
    }
  }
  assert.equal((await handler(req("GET"))).body.items[0].place, place);
  const updated = await handler(req("PATCH", "photo", image.id, { ...meta, place: "Hage D", etag: image.etag }));
  assert.equal(updated.status, 200);
  assert.equal(updated.body.place, "Hage D");
  for (const invalid of [null, "x".repeat(121), "Et\nsted"]) {
    assert.equal((await handler(req("POST", "prepare", undefined, { ...photo, place: invalid }))).status, 400);
  }
});
test("harvests preserve optional measured weight and counts across shared edits and deletion without deleting photos", async () => {
  const store = new MemoryStore();
  const handler = createHandler(store);
  const image = await savedPhoto(store, handler);
  const weighed = await handler(req("POST", "harvest", undefined, { ...harvest, photoIds: [image.id] }));
  assert.equal(weighed.status, 201);
  assert.equal(weighed.body.weight, 1.25);
  assert.equal(weighed.body.count, null);
  assert.equal(weighed.body.harvestedBy, harvest.harvestedBy);
  const another = createHandler(store);
  assert.equal((await another(req("GET", "harvest"))).body.items[0].date, harvest.date);
  const changed = await another(req("PATCH", "harvest", weighed.body.id, { ...weighed.body,
    name: "Squash", weight: null, count: 3 }, ["family"], "two"));
  assert.equal(changed.status, 200);
  assert.equal(changed.body.weight, null);
  assert.equal(changed.body.count, 3);
  assert.equal(changed.body.updatedBy, "two");
  assert.equal((await handler(req("PATCH", "harvest", weighed.body.id, weighed.body))).status, 409);
  assert.equal((await handler(req("DELETE", "harvest", weighed.body.id, { etag: weighed.body.etag }))).status, 409);
  assert.equal((await handler(req("DELETE", "harvest", changed.body.id, { etag: changed.body.etag }))).status, 200);
  assert.deepEqual((await handler(req("GET", "harvest"))).body.items, []);
  assert.equal((await store.get(image.id)).status, "ready");
  const both = await handler(req("POST", "harvest", undefined, { ...harvest, weight: 800, weightUnit: "g", count: 2 }));
  assert.equal(both.status, 201);
  assert.equal(both.body.weight, 800);
  assert.equal(both.body.count, 2);
});
test("harvest measurements reject unknown amounts, impossible dates, unsupported units and non-integer counts", async () => {
  const handler = createHandler(new MemoryStore());
  for (const changes of [
    { weight: null, count: null }, { weight: 0 }, { weight: -1 }, { weight: "1,25" },
    { weight: Infinity }, { weight: 1e308 }, { weightUnit: "poser" }, { count: 0 },
    { count: -1 }, { count: 1.5 }, { count: Number.MAX_SAFE_INTEGER + 1 },
    { date: "" }, { date: "2027-02-29" }, { date: "2027-99-99" }, { harvestedBy: "" },
    { harvestedBy: "To\nnavn" }
  ]) assert.equal((await handler(req("POST", "harvest", undefined, { ...harvest, ...changes }))).status, 400);
  assert.equal((await handler(req("POST", "harvest", undefined, { ...harvest, weight: null, count: 3 }))).status, 201);
});
test("dependency graphs reject self references, missing tasks and cycles without automatically completing", async () => {
  const store = new MemoryStore();
  const handler = createHandler(store);
  const first = (await handler(req("POST", "task", undefined, task))).body;
  const second = (await handler(req("POST", "task", undefined, { ...task, name: "Såplan", phase: 3, dependsOn: [first.id] }))).body;
  assert.deepEqual(second.dependsOn, [first.id]);
  assert.equal(second.completed, false);
  for (const deps of [[first.id], [second.id], [id2]]) {
    assert.equal((await handler(req("PATCH", "task", first.id, { ...task, dependsOn: deps, etag: first.etag }))).status, 400);
  }
  store.locked = true;
  assert.equal((await handler(req("PATCH", "task", first.id, { ...task, completed: true, etag: first.etag }))).status, 409);
  store.locked = false;
  const done = await handler(req("PATCH", "task", first.id, { ...task, completed: true, etag: first.etag }));
  assert.equal(done.status, 200);
  assert.equal((await store.get(second.id, "task")).completed, false);
});
test("task schedule persists original baseline, actual progress and guards with concurrency and legacy compatibility", async () => {
  const store = new MemoryStore();
  const handler = createHandler(store, () => new Date("2027-01-05T12:00:00Z"));
  const scheduled = { ...task, plannedStart: "2027-01-01", plannedEnd: "2027-01-10",
    durationDays: null, earliestStart: "2027-01-01", dateLocked: false, conditionsRequired: true,
    conditionsReady: false, actualStart: "", actualEnd: "" };
  const created = await handler(req("POST", "task", undefined, scheduled));
  assert.equal(created.status, 201);
  assert.equal(created.body.durationDays, 10);
  assert.equal(created.body.baselineStart, "2027-01-01");
  const updated = await handler(req("PATCH", "task", created.body.id, { ...scheduled,
    plannedStart: "2027-01-03", plannedEnd: "2027-01-12", etag: created.body.etag,
    baselineStart: "2030-01-01", completed: true, actualStart: "2027-01-02" }));
  assert.equal(updated.status, 200);
  assert.equal(updated.body.baselineStart, "2027-01-01");
  assert.equal(updated.body.baselineEnd, "2027-01-10");
  assert.equal(updated.body.actualEnd, "2027-01-05");
  assert.equal(updated.body.actualStart, "2027-01-02");
  assert.equal((await handler(req("PATCH", "task", created.body.id, { ...scheduled, etag: created.body.etag }))).status, 409);
  const legacyPayload = await handler(req("PATCH", "task", created.body.id, {
    ...task, completed: true, etag: updated.body.etag
  }));
  assert.equal(legacyPayload.status, 200);
  assert.equal(legacyPayload.body.plannedStart, "2027-01-03");
  assert.equal(legacyPayload.body.actualEnd, "2027-01-05");
  assert.equal(legacyPayload.body.conditionsRequired, true);
  for (const changes of [{ plannedStart: "2027-02-30" }, { plannedEnd: "2026-01-01" },
    { durationDays: 0 }, { durationDays: 367 }, { dateLocked: "yes" }, { actualStart: "2027-01-06" },
    { actualEnd: "2027-01-04" }, { completed: true, actualStart: "2027-01-04", actualEnd: "2027-01-03" }]) {
    assert.equal((await handler(req("POST", "task", undefined, { ...scheduled, ...changes }))).status, 400);
  }
  const legacy = await handler(req("POST", "task", undefined, { ...task, dueDate: "2027-03-01" }));
  const changed = await handler(req("PATCH", "task", legacy.body.id, { ...task, plannedStart: "2027-03-02",
    plannedEnd: "2027-03-03", etag: legacy.body.etag }));
  assert.equal(changed.status, 200);
  assert.equal(changed.body.baselineStart, "2027-03-01");
});
test("prompt library preserves exact text and links only explicitly labelled AI output", async () => {
  const store = new MemoryStore();
  const handler = createHandler(store);
  const documentary = await savedPhoto(store, handler);
  const illustration = await savedPhoto(store, handler, { mediaKind: "illustration" });
  const prompt = { name: "Botanisk utkast", place: "Annet", notes: "", photoIds: [documentary.id],
    prompt: "  Fine ink lines.\n\n Preserve reference shapes.  ", model: "", style: "", version: "1",
    chapter: "", referenceNotes: "", outputId: illustration.id };
  const saved = await handler(req("POST", "prompt", undefined, prompt));
  assert.equal(saved.status, 201);
  assert.equal(saved.body.prompt, prompt.prompt);
  assert.equal(saved.body.outputId, illustration.id);
  assert.equal((await handler(req("POST", "prompt", undefined, { ...prompt, outputId: documentary.id }))).status, 400);
  assert.equal((await handler(req("POST", "prompt", undefined, { ...prompt, prompt: " " }))).status, 400);
  const updated = await handler(req("PATCH", "prompt", saved.body.id, { ...prompt, model: "Actual model", etag: saved.body.etag }));
  assert.equal(updated.status, 200);
  assert.equal((await handler(req("PATCH", "prompt", saved.body.id, { ...prompt, etag: saved.body.etag }))).status, 409);
  assert.equal((await handler(req("DELETE", "prompt", saved.body.id, { etag: saved.body.etag }))).status, 409);
  assert.equal((await handler(req("DELETE", "prompt", saved.body.id, { etag: updated.body.etag }))).status, 200);
  assert.equal((await handler(req("GET", "prompt"))).body.items.length, 0);
  assert.equal((await handler(req("GET"))).body.items.length, 2);
  const minimal = await handler(req("POST", "prompt", undefined, { name: "Vår", prompt: " exact text " }));
  assert.equal(minimal.status, 201);
  assert.equal(minimal.body.prompt, " exact text ");
  assert.equal(minimal.body.promptStatus, "Idé");
  const batch = await handler(req("PATCH", "prompt", minimal.body.id, { name: "Vår", prompt: " exact text ",
    batch: "Vår", promptStatus: "Klar til illustrering", etag: minimal.body.etag }));
  assert.equal(batch.status, 200);
  assert.equal(batch.body.batch, "Vår");
});
test("browser block upload preserves bytes without base64 originals and rejects foreign storage URLs", async () => {
  const bytes = new Uint8Array(9 * 1024 * 1024 + 3);
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
  const file = new Blob([bytes]);
  const chunks = [];
  const progress = [];
  const fakeFetch = async (url, options) => {
    if (new URL(url).searchParams.get("comp") === "block") chunks.push(Buffer.from(await options.body.arrayBuffer()));
    else {
      assert.match(options.body, /<Latest>MDAwMDAw<\/Latest><Latest>MDAwMDAx<\/Latest>/);
      assert.equal(options.headers["x-ms-blob-content-type"], "application/octet-stream");
    }
    return { ok: true };
  };
  await uploadBlocks(file, "https://hage2027archive.blob.core.windows.net/archive/staging/file.cr2?sp=cw",
    "application/octet-stream", (sent) => progress.push(sent), fakeFetch);
  assert.deepEqual(Buffer.concat(chunks), Buffer.from(bytes));
  assert.equal(progress.at(-1), bytes.length);
  await assert.rejects(uploadBlocks(file, "https://attacker.example/archive/file", "image/jpeg", () => {}, fakeFetch), /Ugyldig/);
  await assert.rejects(uploadBlocks(file, "https://hage2027archive.blob.core.windows.net/archive/staging/file?sp=cw",
    "image/jpeg", () => {}, async () => ({ ok: false, status: 403 })), /avvist/);
  assert.equal(fileType({ name: "RAW.CR2", size: 42 }), "application/octet-stream");
  assert.throws(() => fileType({ name: "script.svg", size: 42 }), /støttet/);
});
