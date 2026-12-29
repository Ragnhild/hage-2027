import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID, createHash } from "node:crypto";
import { todayISO } from "../timeline-model.js";

test("live private Azure persistence, SAS upload, byte-exact final copy, CAS and task lock", {
  skip: !process.env.ARCHIVE_STORAGE_CONNECTION_STRING
}, async () => {
  const require = createRequire(import.meta.url);
  const { AzureStore } = require("../api/lib/store.js");
  const { createHandler } = require("../api/lib/archive.js");
  const store = new AzureStore();
  const handler = createHandler(store);
  const records = [];
  const paths = [];
  const request = (method, action, id, body) => ({ method, params: { action, id }, query: {}, body, headers: {
    "x-ms-client-principal": Buffer.from(JSON.stringify({ userId: "integration-test", userDetails: "Synthetic verification",
      userRoles: ["family"] })).toString("base64"), "content-type": "application/json", "x-archive-request": "1"
  } });
  try {
    const bytes = Buffer.from([0, 255, 42, 19, 7, 0]);
    const metadata = { date: "", place: "", caption: "Synthetic test; deleted after verification",
      photographer: "", favorite: false, bookCandidate: false };
    const prepared = await handler(request("POST", "prepare", undefined, { ...metadata, filename: "synthetic.CR2",
      size: bytes.length, contentType: "application/octet-stream", mediaKind: "photo", hasPreview: false }));
    assert.equal(prepared.status, 201, JSON.stringify(prepared.body));
    records.push(["shared", prepared.body.id]);
    const intent = await store.get(prepared.body.id);
    paths.push(intent.staging, intent.original);
    const uploaded = await fetch(prepared.body.uploadUrl, { method: "PUT", headers: {
      "x-ms-blob-type": "BlockBlob", "x-ms-version": "2023-11-03", "Content-Type": "application/octet-stream"
    }, body: bytes });
    assert.equal(uploaded.status, 201);
    const done = await handler(request("POST", "complete", prepared.body.id, {}));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const read = await handler(request("GET", "download", prepared.body.id));
    const originalResponse = await fetch(read.body.url);
    assert.equal(originalResponse.status, 200);
    const original = Buffer.from(await originalResponse.arrayBuffer());
    assert.equal(createHash("sha256").update(original).digest("hex"), createHash("sha256").update(bytes).digest("hex"));
    assert.equal((await fetch(store.container.getBlobClient(intent.original).url)).status, 409);
    const selected = await handler(request("PATCH", "photo", done.body.id, { ...metadata, favorite: true,
      bookCandidate: true, etag: done.body.etag }));
    assert.equal(selected.status, 200, JSON.stringify(selected.body));
    assert.equal((await handler(request("PATCH", "photo", done.body.id, { ...metadata, etag: done.body.etag }))).status, 409);
    assert.equal((await new AzureStore().get(done.body.id)).bookCandidate, true);
    assert.ok((await store.list("")).items.some((item) => item.rowKey === done.body.id));
    const task = await handler(request("POST", "task", undefined, { name: `Synthetic ${randomUUID()}`, place: "Annet",
      notes: "", photoIds: [done.body.id], dueDate: "", period: "", completed: false, phase: 1, dependsOn: [],
      plannedStart: "2027-01-01", plannedEnd: "2027-01-03", durationDays: 3, conditionsRequired: true }));
    assert.equal(task.status, 201, JSON.stringify(task.body));
    records.push(["task", task.body.id]);
    const completed = await handler(request("PATCH", "task", task.body.id, { ...task.body, completed: true }));
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    const persisted = await new AzureStore().get(task.body.id, "task");
    assert.equal(persisted.completed, true);
    assert.equal(persisted.baselineStart, "2027-01-01");
    assert.equal(persisted.baselineEnd, "2027-01-03");
    assert.equal(persisted.actualEnd, todayISO());
    assert.equal(persisted.conditionsRequired, true);
    const prompt = await handler(request("POST", "prompt", undefined, { name: "Synthetic prompt", prompt: " exact\nprompt " }));
    assert.equal(prompt.status, 201, JSON.stringify(prompt.body));
    records.push(["prompt", prompt.body.id]);
    assert.equal((await new AzureStore().get(prompt.body.id, "prompt")).prompt, " exact\nprompt ");
    const harvest = await handler(request("POST", "harvest", undefined, { name: `Synthetic harvest ${randomUUID()}`,
      place: "Annet", date: todayISO(), harvestedBy: "Synthetic verification", notes: "", photoIds: [done.body.id],
      weight: null, weightUnit: "kg", count: 3 }));
    assert.equal(harvest.status, 201, JSON.stringify(harvest.body));
    records.push(["harvest", harvest.body.id]);
    assert.equal(harvest.body.weight, null);
    assert.equal((await new AzureStore().get(harvest.body.id, "harvest")).count, 3);
    const weighed = await handler(request("PATCH", "harvest", harvest.body.id,
      { ...harvest.body, weight: 0.75, count: null }));
    assert.equal(weighed.status, 200, JSON.stringify(weighed.body));
    assert.equal(weighed.body.count, null);
    assert.equal((await new AzureStore().get(harvest.body.id, "harvest")).weight, 0.75);
  } finally {
    for (const [partition, id] of records) await store.table.deleteEntity(partition, id);
    for (const path of paths) await store.container.getBlobClient(path).deleteIfExists();
  }
});
